import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ArtifactGenerationRetryStore, RequeuedGenerationRequest } from "../../artifact-request/ArtifactGenerationRetryService.js";
import { handleArtifactGenerationFailure } from "./artifactGeneration.js";

const requestId = "9b2f6c1e-4d7a-4f0b-8c3e-2a1d5e6f7a8b";

type FailureStepTools = Parameters<typeof handleArtifactGenerationFailure>[2];

class RecordingSteps {
    readonly ran: string[] = [];
    readonly order: string[] = [];
    readonly sleeps: string[] = [];
    readonly eventIds: (string | undefined)[] = [];

    tools(): FailureStepTools {
        return {
            run: async (id: string, fn: () => unknown) => {
                this.ran.push(id);
                this.order.push(id);
                return fn();
            },
            sleep: async (id: string, duration: string) => {
                this.sleeps.push(duration);
                this.order.push(id);
            },
            sendEvent: async (id: string, payload: { id?: string }) => {
                this.eventIds.push(payload.id);
                this.order.push(id);
                return { ids: [] };
            },
        } as unknown as FailureStepTools;
    }
}

class MemoryRetryStore implements ArtifactGenerationRetryStore {
    exhausted = false;
    constructor(public status: string, public attempts: number) {}

    async failedRetryAttempts(): Promise<number | null> {
        return this.status === "FAILED" && !this.exhausted ? this.attempts : null;
    }

    async requeue(ids: string[]): Promise<RequeuedGenerationRequest[]> {
        if (this.status !== "FAILED") return [];
        this.status = "PENDING";
        this.attempts += 1;
        return ids.map(artifactRequestId => ({ artifactRequestId, attempt: this.attempts }));
    }

    async markExhausted(): Promise<void> {
        this.exhausted = true;
    }
}

describe("artifact generation onFailure retry", () => {
    it("marks the request failed before deciding whether to retry", async () => {
        const step = new RecordingSteps();
        await handleArtifactGenerationFailure(requestId, false, step.tools(), {
            markFailed: async () => {},
            retry: new MemoryRetryStore("FAILED", 0),
            maxRequeues: 3,
        });
        assert.equal(step.ran[0], "mark-artifact-request-failed");
    });

    it("sleeps while the request is still FAILED, then requeues, then re-fires", async () => {
        const step = new RecordingSteps();
        const store = new MemoryRetryStore("FAILED", 0);
        let statusDuringSleep: string | undefined;
        const tools = step.tools();
        const sleep = tools.sleep;
        tools.sleep = (async (...args: Parameters<typeof sleep>) => {
            statusDuringSleep = store.status;
            return sleep(...args);
        }) as typeof sleep;

        await handleArtifactGenerationFailure(requestId, false, tools, { markFailed: async () => {}, retry: store, maxRequeues: 3 });

        assert.equal(statusDuringSleep, "FAILED");
        assert.deepEqual(step.order, [
            "mark-artifact-request-failed",
            "load-generation-retry-attempts",
            "generation-retry-backoff",
            "requeue-failed-generation-request",
            "send-generation-retry-event",
        ]);
    });

    it("does not re-fire when the request left FAILED during the backoff", async () => {
        const step = new RecordingSteps();
        const store = new MemoryRetryStore("FAILED", 1);
        const tools = step.tools();
        const sleep = tools.sleep;
        tools.sleep = (async (...args: Parameters<typeof sleep>) => {
            store.status = "COMPLETED";
            return sleep(...args);
        }) as typeof sleep;

        const result = await handleArtifactGenerationFailure(requestId, false, tools, { markFailed: async () => {}, retry: store, maxRequeues: 3 });

        assert.deepEqual(result, { outcome: "skipped" });
        assert.equal(store.attempts, 1);
        assert.deepEqual(step.eventIds, []);
    });

    it("scales backoff with the attempt number and uses a per-attempt event ID", async () => {
        for (const [previousAttempts, backoff] of [[0, "1m"], [1, "5m"], [2, "15m"]] as const) {
            const step = new RecordingSteps();
            const store = new MemoryRetryStore("FAILED", previousAttempts);
            const result = await handleArtifactGenerationFailure(requestId, false, step.tools(), { markFailed: async () => {}, retry: store, maxRequeues: 3 });

            assert.deepEqual(result, { outcome: "retried", attempt: previousAttempts + 1 });
            assert.equal(store.status, "PENDING");
            assert.deepEqual(step.sleeps, [backoff]);
            assert.deepEqual(step.eventIds, [`retry:${requestId}:${previousAttempts + 1}`]);
        }
    });

    it("marks the request exhausted at the cap without sleeping or emitting", async () => {
        const step = new RecordingSteps();
        const store = new MemoryRetryStore("FAILED", 3);
        const result = await handleArtifactGenerationFailure(requestId, false, step.tools(), { markFailed: async () => {}, retry: store, maxRequeues: 3 });

        assert.deepEqual(result, { outcome: "exhausted" });
        assert.equal(store.exhausted, true);
        assert.equal(store.status, "FAILED");
        assert.deepEqual(step.sleeps, []);
        assert.deepEqual(step.eventIds, []);
    });

    it("marks a permanent failure exhausted at once, without sleeping or emitting", async () => {
        const step = new RecordingSteps();
        const store = new MemoryRetryStore("FAILED", 0);
        const result = await handleArtifactGenerationFailure(requestId, true, step.tools(), { markFailed: async () => {}, retry: store, maxRequeues: 3 });

        assert.deepEqual(result, { outcome: "exhausted" });
        assert.equal(store.exhausted, true);
        assert.deepEqual(step.sleeps, []);
        assert.deepEqual(step.eventIds, []);
    });

    it("does nothing when the request is no longer FAILED", async () => {
        const step = new RecordingSteps();
        const store = new MemoryRetryStore("COMPLETED", 0);
        const result = await handleArtifactGenerationFailure(requestId, false, step.tools(), { markFailed: async () => {}, retry: store, maxRequeues: 3 });

        assert.deepEqual(result, { outcome: "skipped" });
        assert.equal(store.status, "COMPLETED");
        assert.deepEqual(step.eventIds, []);
    });
});
