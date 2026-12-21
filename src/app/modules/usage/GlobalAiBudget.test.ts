import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigurationError } from "../../common/errors.js";
import { isTransientGenerationFailure } from "../artifact-generation/generationFailure.js";
import { createArtifactRequest } from "../artifact-request/service.js";
import { totalUnits } from "./AiUsageRepository.js";
import { GenerationPausedError, GlobalAiBudget } from "./GlobalAiBudget.js";
import { readUsageConfig } from "./usageConfig.js";

const now = new Date("2026-12-20T18:30:00Z");

function makeBudget(unitsUsed: number, generationEnabled = true) {
    const usage = { units: unitsUsed, reads: 0 };
    const logs: string[] = [];
    const budget = new GlobalAiBudget({ generationEnabled, dailyUnitBudget: 9_000 }, {
        unitsUsedToday: async () => { usage.reads++; return usage.units; },
    }, (_severity, event) => logs.push(event));
    return { budget, usage, logs };
}

describe("GlobalAiBudget", () => {
    it("allows generation below the daily budget", async () => {
        assert.deepEqual(await makeBudget(8_999.9).budget.check(now), { paused: false });
    });

    it("pauses at the budget until 00:00 UTC", async () => {
        assert.deepEqual(await makeBudget(9_000).budget.check(now), {
            paused: true, reason: "BUDGET", resumesAt: new Date("2026-12-21T00:00:00Z"),
        });
    });

    it("pauses without an end time, or a database read, when generation is switched off", async () => {
        const { budget, usage } = makeBudget(0, false);
        assert.deepEqual(await budget.check(now), { paused: true, reason: "DISABLED", resumesAt: null });
        assert.equal(usage.reads, 0);
    });

    it("logs once per pause", async () => {
        const { budget, usage, logs } = makeBudget(9_000);
        await budget.check(now);
        await budget.check(now);
        assert.deepEqual(logs, ["usage.global_budget.paused"]);
        usage.units = 0;
        await budget.check(now);
        usage.units = 9_000;
        await budget.check(now);
        assert.equal(logs.length, 2);
    });

    it("rejects a new request before any LLM call, and the failure is permanent", async () => {
        let llmCalls = 0;
        await assert.rejects(createArtifactRequest(
            { repositoryId: "repository-id", instructions: "Write about login", artifactTypes: ["X_POST"] },
            {
                userId: "user-id",
                budget: makeBudget(9_000).budget,
                intentResolver: { interpret: async () => { llmCalls++; throw new Error("unexpected call"); } },
            },
        ), error => {
            assert.ok(error instanceof GenerationPausedError);
            assert.deepEqual([error.status, error.code], [503, "GENERATION_PAUSED"]);
            assert.match(String(error.details?.resumesAt), /T00:00:00\.000Z$/);
            assert.equal(isTransientGenerationFailure(error), false);
            return true;
        });
        assert.equal(llmCalls, 0);
    });
});

describe("totalUnits", () => {
    const costs = { cheap: { inputPerMillion: 10, outputPerMillion: 20 }, dear: { inputPerMillion: 30, outputPerMillion: 60 } };
    const million = { reportedUnits: 0, unpricedInputTokens: 1_000_000, unpricedOutputTokens: 1_000_000 };

    it("adds reported units to the priced tokens of calls without them", () => {
        assert.equal(totalUnits([{ ...million, model: "cheap", reportedUnits: 0.5 }], costs), 30.5);
        assert.equal(totalUnits([], costs), 0);
    });

    it("charges unknown models at the highest rate", () => {
        for (const model of ["other", "constructor", null]) assert.equal(totalUnits([{ ...million, model }], costs), 90);
    });
});

describe("readUsageConfig", () => {
    it("has working defaults and accepts overrides", () => {
        const defaults = readUsageConfig({ AI_GENERATION_ENABLED: "", AI_DAILY_UNIT_BUDGET: "" });
        assert.equal(defaults.generationEnabled, true);
        assert.equal(defaults.dailyUnitBudget, 9_000);
        assert.ok(defaults.modelUnitCosts["@cf/google/gemma-4-26b-a4b-it"]);
        const custom = readUsageConfig({
            AI_GENERATION_ENABLED: "False",
            AI_DAILY_UNIT_BUDGET: "100",
            AI_MODEL_UNIT_COSTS: '{"m":{"inputPerMillion":1,"outputPerMillion":2}}',
        });
        assert.deepEqual(custom, { generationEnabled: false, dailyUnitBudget: 100, modelUnitCosts: { m: { inputPerMillion: 1, outputPerMillion: 2 } } });
    });

    it("rejects values it can't enforce", () => {
        for (const input of [
            { AI_GENERATION_ENABLED: "maybe" },
            { AI_DAILY_UNIT_BUDGET: "lots" },
            { AI_MODEL_UNIT_COSTS: "not json" },
            { AI_MODEL_UNIT_COSTS: "{}" },
            { AI_MODEL_UNIT_COSTS: '{"m":{"inputPerMillion":-1,"outputPerMillion":2}}' },
        ]) assert.throws(() => readUsageConfig(input), ConfigurationError, JSON.stringify(input));
    });
});
