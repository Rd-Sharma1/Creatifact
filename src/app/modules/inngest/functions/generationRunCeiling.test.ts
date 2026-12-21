import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { NonRetriableError } from "inngest";
import type { ArtifactCandidate, ArtifactGenerationContext, ArtifactRequestStatus, ArtifactType, GeneratedArtifactCandidates } from "../../../../domain/types.js";
import { readGenerationRetryLimits } from "../../../../config/environment.js";
import { UpstreamProviderError } from "../../../common/errors.js";
import type { ArtifactGenerationPersistence } from "../../artifact-generation/ArtifactGenerationPersistenceService.js";
import { ArtifactGenerationWorkflowService } from "../../artifact-generation/ArtifactGenerationWorkflowService.js";
import { OpenRouterCandidateGenerator } from "../../artifact-generation/OpenRouterCandidateGenerator.js";
import { GenerationPausedError } from "../../usage/GlobalAiBudget.js";
import { artifactGeneration, handleArtifactGenerationFailure, isPermanentGenerationFailure, toGenerationStepError } from "./artifactGeneration.js";

const requestId = "9b2f6c1e-4d7a-4f0b-8c3e-2a1d5e6f7a8b";
const limits = readGenerationRetryLimits({});

/** Plays Inngest's part: step retries, then onFailure, then any event onFailure sends. Every LLM call goes through `callLlm`. */
async function runToCompletion(types: ArtifactType[], callLlm: (type: ArtifactType) => Promise<unknown>, freshAttempts = limits.freshAttempts, checkBudget = async () => {}) {
    const row = { status: "PENDING" as ArtifactRequestStatus, requeues: 0, exhausted: false };
    const persistence: ArtifactGenerationPersistence = {
        async expiresAt() { return new Date(Date.now() + 60_000); },
        async markExpired() { assert.fail("the request has not expired"); },
        async markGenerating() {
            if (row.status === "PENDING") row.status = "GENERATING";
            return row.status;
        },
        async markCompleted() { row.status = "COMPLETED"; },
        async markFailed() { if (row.status === "GENERATING") row.status = "FAILED"; },
        async markCancelled() {},
        async findCandidates(): Promise<ArtifactCandidate[]> { return []; },
        async persistCandidatesIfAbsent(): Promise<ArtifactCandidate[]> { return []; },
    };
    const context: ArtifactGenerationContext = {
        artifactRequest: { id: requestId, instructions: null, scope: { type: "TODAY" } },
        repository: { id: "repository-id", owner: "example", name: "project" },
        requestedArtifactTypes: types,
        changeSets: [],
        evidence: [],
    };
    let llmCalls = 0;
    const workflow = new ArtifactGenerationWorkflowService(
        { build: async () => context },
        {
            generateType: (generationContext, type, trace): Promise<GeneratedArtifactCandidates> =>
                new OpenRouterCandidateGenerator(type, {
                    completeJson: async <T>() => {
                        llmCalls++;
                        return await callLlm(type) as T;
                    },
                }).generate(generationContext, trace),
        },
        persistence,
        () => {},
        freshAttempts,
        { assertAvailable: checkBudget },
    );

    let runs = 0;
    let deliveries = 1;
    while (deliveries > 0) {
        deliveries--;
        let failure: Error | undefined;
        for (let attempt = 0; attempt <= limits.stepRetries; attempt++) {
            assert.ok(++runs <= 50, "generation never stopped retrying");
            try {
                await workflow.run(requestId, undefined, undefined, attempt);
                failure = undefined;
                break;
            } catch (error) {
                failure = toGenerationStepError(error, attempt) as Error;
                if (failure instanceof NonRetriableError) break;
            }
        }
        if (!failure) break;
        const step = {
            run: async (_id: string, fn: () => unknown) => fn(),
            sleep: async () => {},
            sendEvent: async () => { deliveries++; return { ids: [] }; },
        } as unknown as Parameters<typeof handleArtifactGenerationFailure>[2];
        await handleArtifactGenerationFailure(requestId, isPermanentGenerationFailure(failure), step, {
            markFailed: () => persistence.markFailed(requestId),
            maxRequeues: limits.maxRequeues,
            retry: {
                failedRetryAttempts: async () => (row.status === "FAILED" && !row.exhausted ? row.requeues : null),
                requeue: async () => {
                    row.status = "PENDING";
                    return [{ artifactRequestId: requestId, attempt: ++row.requeues }];
                },
                markExhausted: async () => { row.exhausted = true; },
            },
        });
    }
    return { runs, llmCalls, row };
}

describe("generation run ceiling", () => {
    it("registers the configured step retries with Inngest", () => {
        assert.equal(artifactGeneration.opts.retries, readGenerationRetryLimits().stepRetries);
    });

    it("stops after one run when the failure is permanent", async () => {
        const result = await runToCompletion(["X_POST"], async () => { throw new UpstreamProviderError("Gemini", 400); });
        assert.equal(result.runs, 1);
        assert.equal(result.llmCalls, 1);
        assert.deepEqual(result.row, { status: "FAILED", requeues: 0, exhausted: true });
    });

    it("stops at four runs when every attempt fails transiently", async () => {
        for (const status of [429, 503, undefined]) {
            const result = await runToCompletion(["X_POST"], async () => { throw new UpstreamProviderError("Gemini", status); });
            assert.equal(result.runs, 4);
            assert.equal(result.llmCalls, 4);
            assert.deepEqual(result.row, { status: "FAILED", requeues: 1, exhausted: true });
        }
    });

    it("fails for good without an LLM call when the AI budget is paused", async () => {
        const result = await runToCompletion(["X_POST"], async () => assert.fail("no LLM call expected"), 1, async () => {
            throw new GenerationPausedError(null);
        });
        assert.equal(result.runs, 1);
        assert.equal(result.llmCalls, 0);
        assert.deepEqual(result.row, { status: "FAILED", requeues: 0, exhausted: true });
    });

    it("stops after two runs when the provider's output stays unusable", async () => {
        const result = await runToCompletion(["X_POST"], async () => { throw new UpstreamProviderError("Gemini", 200); });
        assert.equal(result.runs, 2);
        assert.equal(result.row.exhausted, true);
    });

    it("stops at once when one type has failed for good, even if the other could recover", async () => {
        const result = await runToCompletion(["X_POST", "LINKEDIN_POST"], async type => {
            throw new UpstreamProviderError("Gemini", type === "X_POST" ? 400 : 503);
        });
        assert.equal(result.runs, 1);
        assert.equal(result.llmCalls, 2);
        assert.equal(result.row.exhausted, true);
    });

    // No claims: the validator rejects this before it would make a review call.
    const rejectedDrafts = { candidates: [{ angle: "Token validation", content: "Login validates tokens.", claims: [] }] };

    it("gives a rejected platform the configured number of fresh attempts within one run", async () => {
        for (const freshAttempts of [0, 1, 2]) {
            const result = await runToCompletion(["X_POST"], async () => rejectedDrafts, freshAttempts);
            assert.equal(result.runs, 1);
            assert.equal(result.llmCalls, 1 + freshAttempts);
            assert.deepEqual(result.row, { status: "FAILED", requeues: 0, exhausted: true });
        }
    });

    it("never grants more than one fresh attempt, even when the provider fails during it", async () => {
        let calls = 0;
        const result = await runToCompletion(["X_POST"], async () => {
            if (calls++ === 0) return rejectedDrafts;
            throw new UpstreamProviderError("Gemini", 503);
        });
        assert.equal(result.runs, 1);
        assert.equal(result.llmCalls, 2);
        assert.equal(result.row.exhausted, true);
    });

    it("still allows the fresh attempt when the rejection follows a transient failure", async () => {
        let calls = 0;
        const result = await runToCompletion(["X_POST"], async () => {
            if (calls++ === 0) throw new UpstreamProviderError("Gemini", 503);
            return rejectedDrafts;
        });
        assert.equal(result.runs, 2);
        assert.equal(result.llmCalls, 3);
        assert.equal(result.row.exhausted, true);
    });
});
