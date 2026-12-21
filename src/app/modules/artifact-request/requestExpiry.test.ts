import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UpstreamProviderError } from "../../common/errors.js";
import { failureReasonFrom } from "./failureReason.js";
import { effectiveStatus } from "./requestExpiry.js";
import { sendOrFail } from "./service.js";

const now = new Date("2026-12-20T12:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

describe("effectiveStatus", () => {
    it("treats unfinished requests as failed from ten minutes on", () => {
        for (const status of ["PENDING", "GENERATING"] as const) {
            assert.equal(effectiveStatus({ status, createdAt: minutesAgo(9.9) }, now), status);
            assert.equal(effectiveStatus({ status, createdAt: minutesAgo(10) }, now), "FAILED");
        }
        assert.equal(effectiveStatus({ status: "COMPLETED", createdAt: minutesAgo(600) }, now), "COMPLETED");
    });
});

describe("sendOrFail", () => {
    it("fails the request and reports an error when the event can't be sent", async () => {
        const failed: string[] = [];
        const requests = { failForGood: async (id: string) => { failed.push(id); } };
        await sendOrFail("sent", async () => {}, requests);
        await assert.rejects(sendOrFail("unsent", async () => { throw new Error("offline"); }, requests), UpstreamProviderError);
        assert.deepEqual(failed, ["unsent"]);
    });
});

describe("failureReasonFrom", () => {
    const run = (outcome: string, failureCategory: string | null, retryAttempt = 0, workflowRunId = "run-2") =>
        ({ outcome, failureCategory, retryAttempt, workflowRunId });

    it("names the cause of the last attempt, newest run first", () => {
        assert.equal(failureReasonFrom([run("FAILED", "UPSTREAM")]), "AI_UNAVAILABLE");
        assert.equal(failureReasonFrom([run("REJECTED", "VALIDATION"), run("SUCCEEDED", null)]), "DRAFTS_REJECTED");
        assert.equal(failureReasonFrom([run("REJECTED", "VALIDATION"), run("FAILED", "UPSTREAM")]), "AI_UNAVAILABLE");
        assert.equal(failureReasonFrom([run("FAILED", "OUTPUT_SCHEMA")]), "INTERNAL");
        assert.equal(failureReasonFrom([]), "INTERNAL");
    });

    it("ignores earlier attempts and runs", () => {
        assert.equal(failureReasonFrom([run("REJECTED", "VALIDATION", 1), run("FAILED", "UPSTREAM", 0)]), "DRAFTS_REJECTED");
        assert.equal(failureReasonFrom([run("REJECTED", "VALIDATION"), run("FAILED", "UPSTREAM", 0, "run-1")]), "DRAFTS_REJECTED");
    });
});
