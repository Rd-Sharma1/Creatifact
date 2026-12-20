import { NonRetriableError, type GetStepTools } from "inngest";
import { readGenerationRetryLimits } from "../../../../config/environment.js";
import { ArtifactTypesGenerationFailedError, artifactGenerationWorkflowService } from "../../artifact-generation/ArtifactGenerationWorkflowService.js";
import { isTransientGenerationFailure } from "../../artifact-generation/generationFailure.js";
import {
    artifactGenerationRetryService,
    type ArtifactGenerationRetryStore,
} from "../../artifact-request/ArtifactGenerationRetryService.js";
import { inngest } from "../client.js";
import { writeLog } from "../../../common/logger.js";
import { parseOrThrow } from "../../../common/validation.js";
import { artifactGenerationCancelledEventSchema, artifactGenerationRequestedEventSchema } from "../eventSchemas.js";

const retryLimits = readGenerationRetryLimits();

// Backoff before each requeue; requeues beyond the list reuse the last wait.
export const GENERATION_RETRY_BACKOFF = ["1m", "5m", "15m"] as const;

type FailureSteps = Pick<GetStepTools<typeof inngest>, "run" | "sleep" | "sendEvent">;

export type ArtifactGenerationFailureDeps = {
    markFailed: (artifactRequestId: string) => Promise<void>;
    retry: ArtifactGenerationRetryStore;
    maxRequeues: number;
};

/** Stops Inngest from retrying a step whose failure would only repeat. */
export function toGenerationStepError(error: unknown, attempt: number): unknown {
    const transient = error instanceof ArtifactTypesGenerationFailedError
        ? error.transient
        : isTransientGenerationFailure(error, attempt);
    if (transient) return error;
    return new NonRetriableError(error instanceof Error ? error.message : "Artifact generation failed permanently");
}

/** Inngest rebuilds the error for onFailure, so its name is what survives, not its class. */
export function isPermanentGenerationFailure(error: Pick<Error, "name">): boolean {
    return error.name === "NonRetriableError";
}

export async function handleArtifactGenerationFailure(
    artifactRequestId: string,
    permanent: boolean,
    step: FailureSteps,
    deps: ArtifactGenerationFailureDeps = {
        markFailed: id => artifactGenerationWorkflowService.markFailed(id),
        retry: artifactGenerationRetryService,
        maxRequeues: retryLimits.maxRequeues,
    },
): Promise<{ outcome: "retried"; attempt: number } | { outcome: "exhausted" } | { outcome: "skipped" }> {
    await step.run("mark-artifact-request-failed", async () => {
        await deps.markFailed(artifactRequestId);
    });

    const attempts = await step.run("load-generation-retry-attempts", () => deps.retry.failedRetryAttempts(artifactRequestId));
    // Not FAILED (e.g. a stale failure for a request that has since completed) or already exhausted.
    if (attempts === null) return { outcome: "skipped" };

    if (permanent || attempts >= deps.maxRequeues) {
        await step.run("mark-generation-retries-exhausted", () => deps.retry.markExhausted([artifactRequestId]));
        writeLog("warn", "artifact_generation_retry.exhausted", { artifactRequestId, attempts, permanent });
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
        retries: retryLimits.stepRetries,
        onFailure: async ({ error, event, step }) => {
            const { artifactRequestId } = parseOrThrow(artifactGenerationRequestedEventSchema, event.data.event.data);
            return handleArtifactGenerationFailure(artifactRequestId, isPermanentGenerationFailure(error), step);
        },
    },
    async ({ event, step, runId, attempt }) => {
        const { artifactRequestId, correlationId } = parseOrThrow(artifactGenerationRequestedEventSchema, event.data);
        return step.run("generate-and-persist-artifacts", async () => {
            try {
                return await artifactGenerationWorkflowService.run(artifactRequestId, correlationId, runId, attempt);
            } catch (error) {
                throw toGenerationStepError(error, attempt);
            }
        });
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
