import type { GetStepTools } from "inngest";
import { artifactGenerationWorkflowService } from "../../artifact-generation/ArtifactGenerationWorkflowService.js";
import {
    artifactGenerationRetryService,
    MAX_GENERATION_RETRY_ATTEMPTS,
    type ArtifactGenerationRetryStore,
} from "../../artifact-request/ArtifactGenerationRetryService.js";
import { inngest } from "../client.js";
import { writeLog } from "../../../common/logger.js";
import { parseOrThrow } from "../../../common/validation.js";
import { artifactGenerationCancelledEventSchema, artifactGenerationRequestedEventSchema } from "../eventSchemas.js";

// Backoff before re-firing retry attempt 1, 2 and 3.
export const GENERATION_RETRY_BACKOFF = ["1m", "5m", "15m"] as const;

type FailureSteps = Pick<GetStepTools<typeof inngest>, "run" | "sleep" | "sendEvent">;

export type ArtifactGenerationFailureDeps = {
    markFailed: (artifactRequestId: string) => Promise<void>;
    retry: ArtifactGenerationRetryStore;
};

export async function handleArtifactGenerationFailure(
    artifactRequestId: string,
    step: FailureSteps,
    deps: ArtifactGenerationFailureDeps = {
        markFailed: id => artifactGenerationWorkflowService.markFailed(id),
        retry: artifactGenerationRetryService,
    },
): Promise<{ outcome: "retried"; attempt: number } | { outcome: "exhausted" } | { outcome: "skipped" }> {
    await step.run("mark-artifact-request-failed", async () => {
        await deps.markFailed(artifactRequestId);
    });

    const attempts = await step.run("load-generation-retry-attempts", () => deps.retry.failedRetryAttempts(artifactRequestId));
    // Not FAILED (e.g. a stale failure for a request that has since completed) or already exhausted.
    if (attempts === null) return { outcome: "skipped" };

    if (attempts >= MAX_GENERATION_RETRY_ATTEMPTS) {
        await step.run("mark-generation-retries-exhausted", () => deps.retry.markExhausted([artifactRequestId]));
        writeLog("warn", "artifact_generation_retry.exhausted", { artifactRequestId, attempts });
        return { outcome: "exhausted" };
    }

    // Wait while the row is still FAILED, so its status stays honest until a retry is actually fired.
    const backoff = GENERATION_RETRY_BACKOFF[attempts] ?? "15m";
    await step.sleep("generation-retry-backoff", backoff);

    const [requeued] = await step.run("requeue-failed-generation-request", () => deps.retry.requeue([artifactRequestId]));
    if (!requeued) return { outcome: "skipped" };

    await step.sendEvent("send-generation-retry-event", {
        id: `retry:${artifactRequestId}:${requeued.attempt}`,
        name: "artifact/generation.requested",
        data: parseOrThrow(artifactGenerationRequestedEventSchema, { artifactRequestId }),
    });
    writeLog("info", "artifact_generation_retry.scheduled", { artifactRequestId, attempt: requeued.attempt, backoff });
    return { outcome: "retried", attempt: requeued.attempt };
}

export const artifactGeneration = inngest.createFunction(
    {
        id: "generate-artifacts-for-request",
        name: "Generate artifacts for ArtifactRequest",
        triggers: [{ event: "artifact/generation.requested" }],
        concurrency: { limit: 1, key: "event.data.artifactRequestId" },
        onFailure: async ({ event, step }) => {
            const { artifactRequestId } = parseOrThrow(artifactGenerationRequestedEventSchema, event.data.event.data);
            return handleArtifactGenerationFailure(artifactRequestId, step);
        },
    },
    async ({ event, step, runId, attempt }) => {
        const { artifactRequestId, correlationId } = parseOrThrow(artifactGenerationRequestedEventSchema, event.data);
        return step.run("generate-and-persist-artifacts", async () =>
            artifactGenerationWorkflowService.run(artifactRequestId, correlationId, runId, attempt),
        );
    },
);

export const artifactGenerationCancelled = inngest.createFunction(
    {
        id: "mark-artifact-request-cancelled",
        name: "Mark cancelled ArtifactRequest generation",
        triggers: [{
            event: "inngest/function.cancelled",
            if: "event.data.function_id == 'creatifact-artifact-app-generate-artifacts-for-request'",
        }],
    },
    async ({ event, step }) => {
        const cancelled = parseOrThrow(artifactGenerationCancelledEventSchema, event.data);
        const { artifactRequestId } = cancelled.event.data;
        await step.run("mark-cancelled-artifact-request-failed", async () => {
            await artifactGenerationWorkflowService.markCancelled(artifactRequestId);
        });
        return { artifactRequestId, handled: true };
    },
);
