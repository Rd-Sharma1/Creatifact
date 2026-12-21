import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigurationError } from "../../common/errors.js";
import { createArtifactRequest } from "../artifact-request/service.js";
import { UsageLimitReachedError, readUserLimits } from "./UserUsageLimits.js";
import { evaluate } from "./UserUsagePolicy.js";

const now = new Date("2026-12-21T12:00:00Z");
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 60 * 60_000);
const limits = { perDay: 3, perMonth: 10, concurrent: 1 };
const idle = { counted: [], inProgressUntil: [] };

describe("evaluate", () => {
    it("allows drafts below every limit", () => {
        assert.deepEqual(evaluate(idle, limits, now), { allowed: true });
        assert.deepEqual(evaluate({ counted: [hoursAgo(5), hoursAgo(1)], inProgressUntil: [] }, limits, now), { allowed: true });
    });

    it("stops at the daily limit until the oldest of the day's drafts is 24 hours old", () => {
        const counted = [hoursAgo(20), hoursAgo(5), hoursAgo(1)];
        assert.deepEqual(evaluate({ counted, inProgressUntil: [] }, limits, now), {
            allowed: false, limit: "DAILY", resetsAt: new Date("2026-12-21T16:00:00Z"),
        });
        // Exactly 24 hours old: outside the window.
        assert.deepEqual(evaluate({ counted: [hoursAgo(24), hoursAgo(5), hoursAgo(1)], inProgressUntil: [] }, limits, now), { allowed: true });
    });

    it("stops at the monthly limit and reports the later reset when both are reached", () => {
        const counted = [...Array.from({ length: 7 }, (_, day) => hoursAgo(24 * (29 - day))), hoursAgo(3), hoursAgo(2), hoursAgo(1)];
        assert.deepEqual(evaluate({ counted, inProgressUntil: [] }, limits, now), {
            allowed: false, limit: "MONTHLY", resetsAt: new Date("2026-12-22T12:00:00Z"),
        });
    });

    it("reports when a slot frees even if the limit was lowered below the current count", () => {
        const counted = [hoursAgo(4), hoursAgo(3), hoursAgo(2), hoursAgo(1)];
        assert.deepEqual(evaluate({ counted, inProgressUntil: [] }, { ...limits, perDay: 2 }, now), {
            allowed: false, limit: "DAILY", resetsAt: new Date("2026-12-22T10:00:00Z"),
        });
    });

    it("allows one draft at a time, freeing when the running one finishes or expires", () => {
        const until = new Date("2026-12-21T12:08:00Z");
        assert.deepEqual(evaluate({ counted: [hoursAgo(0)], inProgressUntil: [until] }, limits, now), {
            allowed: false, limit: "CONCURRENT", resetsAt: until,
        });
        assert.deepEqual(evaluate({ counted: [hoursAgo(0)], inProgressUntil: [until] }, { ...limits, concurrent: 2 }, now), { allowed: true });
    });

    it("blocks with no reset time when a limit is 0", () => {
        assert.deepEqual(evaluate(idle, { ...limits, perDay: 0 }, now), { allowed: false, limit: "DAILY", resetsAt: null });
        assert.deepEqual(evaluate(idle, { ...limits, concurrent: 0 }, now), { allowed: false, limit: "CONCURRENT", resetsAt: null });
    });
});

describe("readUserLimits", () => {
    it("defaults to 3 a day, 10 a month and 1 at a time, and rejects bad values", () => {
        assert.deepEqual(readUserLimits({}), limits);
        assert.deepEqual(readUserLimits({ FREE_DRAFTS_PER_DAY: "5", FREE_DRAFTS_PER_MONTH: "30", FREE_CONCURRENT_DRAFTS: "" }), {
            perDay: 5, perMonth: 30, concurrent: 1,
        });
        for (const value of ["-1", "1.5", "many"]) assert.throws(() => readUserLimits({ FREE_DRAFTS_PER_DAY: value }), ConfigurationError);
    });
});

describe("createArtifactRequest per-user limits", () => {
    it("rejects a user at their limit before any LLM call", async () => {
        let llmCalls = 0;
        const resetsAt = new Date("2026-12-22T08:00:00Z");
        await assert.rejects(createArtifactRequest(
            { repositoryId: "repository-id", instructions: "Write about login", artifactTypes: ["X_POST"] },
            {
                userId: "user-id",
                budget: { assertAvailable: async () => {} },
                userLimits: {
                    precheck: async () => { throw new UsageLimitReachedError("DAILY", resetsAt); },
                    lockAndCheck: async () => assert.fail("the precheck should stop it first"),
                },
                intentResolver: { interpret: async () => { llmCalls++; throw new Error("unexpected call"); } },
            },
        ), error => {
            assert.ok(error instanceof UsageLimitReachedError);
            assert.deepEqual([error.status, error.code, error.details], [429, "USAGE_LIMIT_REACHED", { limit: "DAILY", resetsAt: resetsAt.toISOString() }]);
            return true;
        });
        assert.equal(llmCalls, 0);
    });
});
