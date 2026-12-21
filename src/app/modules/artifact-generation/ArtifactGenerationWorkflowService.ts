import type { ArtifactGenerationContextService } from "./ArtifactGenerationContextService.js";
import type { ArtifactCandidate, ArtifactGenerationContext, ArtifactGenerationTrace, ArtifactType, GeneratedArtifactCandidates } from "../../../domain/types.js";
import { artifactGenerationContextService } from "./ArtifactGenerationContextService.js";
import type { ArtifactGenerationPersistence } from "./ArtifactGenerationPersistenceService.js";
import { artifactGenerationPersistence } from "./ArtifactGenerationPersistenceService.js";
import type { ArtifactGenerationService } from "./ArtifactGenerationService.js";
import { artifactGenerationService } from "./ArtifactGenerationService.js";
import { ApplicationError, ConflictError } from "../../common/errors.js";
import { writeLog, type StructuredLogFields, type LogSeverity } from "../../common/logger.js";
import { LlmProviderError } from "../llm/LlmClient.js";
import { isTransientGenerationFailure } from "./generationFailure.js";
import { CandidateValidationError } from "./CandidateValidator.js";
import { globalAiBudget, type AiBudgetGuard } from "../usage/GlobalAiBudget.js";
import { readGenerationRetryLimits } from "../../../config/environment.js";

type WorkflowLogger = (severity: LogSeverity, event: string, fields?: StructuredLogFields) => void;

export type ArtifactGenerationOutcome = { type: ArtifactType; candidates: ArtifactCandidate[] };

export class ArtifactTypesGenerationFailedError extends Error {
    constructor(
        readonly failedTypes: ArtifactType[],
        /** True when repeating the run could still complete the request: no type has failed for good. */
        readonly transient: boolean,
    ) {
        super("Candidate generation failed for one or more requested artifact types");
        this.name = "ArtifactTypesGenerationFailedError";
    }
}

export class ArtifactGenerationWorkflowService {
    constructor(
        private readonly contextService: Pick<ArtifactGenerationContextService, "build"> = artifactGenerationContextService,
        private readonly generationService: Pick<ArtifactGenerationService, "generateType"> = artifactGenerationService,
        private readonly persistence: ArtifactGenerationPersistence = artifactGenerationPersistence,
        private readonly logger: WorkflowLogger = writeLog,
        private readonly freshAttempts: number = readGenerationRetryLimits().freshAttempts,
        private readonly budget: AiBudgetGuard = globalAiBudget,
    ) {}

    markFailed(artifactRequestId: string): Promise<void> {
        return this.persistence.markFailed(artifactRequestId);
    }

    markCancelled(artifactRequestId: string): Promise<void> {
        return this.persistence.markCancelled(artifactRequestId);
    }

    async run(
        artifactRequestId: string,
        correlationId?: string,
        workflowRunId?: string,
        retryAttempt?: number,
    ): Promise<ArtifactGenerationOutcome[]> {
        const expiresAt = await this.persistence.expiresAt(artifactRequestId);
        const msLeft = expiresAt.getTime() - Date.now();
        if (msLeft <= 0) return this.expire(artifactRequestId, []);
        // Passed down to every AI call, so none starts or keeps running after the request has expired.
        const expired = AbortSignal.timeout(msLeft);

        let status: Awaited<ReturnType<ArtifactGenerationPersistence["markGenerating"]>>;
        try {
            status = await this.persistence.markGenerating(artifactRequestId);
        } catch (error) {
            this.logWorkflowFailure(artifactRequestId, "status_transition", error, correlationId, workflowRunId, retryAttempt);
            throw error;
        }
        if (status === "COMPLETED") return [];
        if (status !== "GENERATING") throw new ConflictError("ArtifactRequest cannot generate from its current state");
        const trace: ArtifactGenerationTrace = {
            artifactRequestId,
            ...(correlationId ? { correlationId } : { correlationId: artifactRequestId }),
            ...(workflowRunId ? { workflowRunId } : {}),
            ...(retryAttempt !== undefined ? { retryAttempt } : {}),
        };
        this.logger("info", "artifact_generation.started", trace);

        // After markGenerating, because only a GENERATING request can be marked failed.
        try {
            await this.budget.assertAvailable();
        } catch (error) {
            this.logWorkflowFailure(artifactRequestId, "budget_check", error, trace.correlationId, workflowRunId, retryAttempt);
            throw error;
        }

        let context: Awaited<ReturnType<ArtifactGenerationContextService["build"]>>;
        try {
            context = await this.contextService.build(artifactRequestId);
        } catch (error) {
            this.logWorkflowFailure(artifactRequestId, "context_build", error, trace.correlationId, workflowRunId, retryAttempt);
            throw error;
        }
        const outcomes: ArtifactGenerationOutcome[] = [];
        const failedTypes: ArtifactType[] = [];
        let canRecover = true;

        for (const type of context.requestedArtifactTypes) {
            if (expired.aborted) break;
            let stage = "candidate_lookup";
            try {
                const existing = await this.persistence.findCandidates(artifactRequestId, type);
                if (existing.length > 0) {
                    outcomes.push({ type, candidates: existing });
                    this.logger("info", "artifact_generation.type_skipped", { ...trace, type, candidateCount: existing.length });
                    continue;
                }

                stage = "generation_and_evaluation";
                const generated = await this.generateWithFreshAttempts(context, type, trace, expired);
                stage = "candidate_persistence";
                const candidates = await this.persistence.persistCandidatesIfAbsent(artifactRequestId, generated);
                outcomes.push({ type, candidates });
                this.logger("info", "artifact_generation.type_completed", { ...trace, type, candidateCount: candidates.length });
            } catch (error) {
                failedTypes.push(type);
                const transient = isTransientGenerationFailure(error, retryAttempt);
                canRecover &&= transient;
                this.logger("error", "artifact_generation.type_failed", {
                    ...trace,
                    type,
                    stage,
                    transient,
                    errorName: error instanceof Error ? error.name : "UnknownError",
                    ...(error instanceof ApplicationError ? { errorCode: error.code } : {}),
                    provider: error instanceof LlmProviderError ? error.provider.toLowerCase() : undefined,
                    ...(error instanceof LlmProviderError && error.providerStatus !== undefined ? { providerStatus: error.providerStatus } : {}),
                    diagnosticCode: error instanceof LlmProviderError ? error.diagnosticCode : "UNEXPECTED_ERROR",
                });
            }
        }

        if (expired.aborted && outcomes.length < context.requestedArtifactTypes.length) return this.expire(artifactRequestId, outcomes);
        if (failedTypes.length > 0) throw new ArtifactTypesGenerationFailedError(failedTypes, canRecover);
        try {
            await this.persistence.markCompleted(artifactRequestId);
        } catch (error) {
            this.logWorkflowFailure(artifactRequestId, "status_completion", error, trace.correlationId, workflowRunId, retryAttempt);
            throw error;
        }
        this.logger("info", "artifact_generation.completed", trace);
        return outcomes;
    }

    // Once a type's drafts are rejected, only its fresh attempts remain. If one hits a provider error the rejection
    // still stands, so a later run can't grant more.
    private async generateWithFreshAttempts(
        context: ArtifactGenerationContext,
        type: ArtifactType,
        trace: ArtifactGenerationTrace,
        expired: AbortSignal,
    ): Promise<GeneratedArtifactCandidates> {
        let rejection: CandidateValidationError | undefined;
        for (let freshAttempt = 0; freshAttempt <= this.freshAttempts; freshAttempt++) {
            try {
                expired.throwIfAborted();
                const generated = await this.generationService.generateType(context, type, trace, expired);
                expired.throwIfAborted(); // Finished too late: the user has already been told it failed.
                return generated;
            } catch (error) {
                if (error instanceof CandidateValidationError) {
                    rejection = error;
                } else if (!rejection) {
                    throw error;
                }
                this.logger("warn", "artifact_generation.attempt_failed", {
                    ...trace,
                    type,
                    freshAttempt,
                    errorName: error instanceof Error ? error.name : "UnknownError",
                    ...(error instanceof LlmProviderError ? { diagnosticCode: error.diagnosticCode, providerStatus: error.providerStatus } : {}),
                });
            }
        }
        throw rejection;
    }

    // Returns normally, so Inngest neither retries the run nor requeues the request.
    private async expire(artifactRequestId: string, outcomes: ArtifactGenerationOutcome[]): Promise<ArtifactGenerationOutcome[]> {
        await this.persistence.markExpired(artifactRequestId);
        this.logger("warn", "artifact_generation.expired", { artifactRequestId });
        return outcomes;
    }

    private logWorkflowFailure(
        artifactRequestId: string,
        stage: string,
        error: unknown,
        correlationId?: string,
        workflowRunId?: string,
        retryAttempt?: number,
    ): void {
        this.logger("error", "artifact_generation.workflow_failed", {
            artifactRequestId,
            correlationId,
            workflowRunId,
            retryAttempt,
            stage,
            errorName: error instanceof Error ? error.name : "UnknownError",
            ...(error instanceof ApplicationError ? { errorCode: error.code } : {}),
        });
    }
}

export const artifactGenerationWorkflowService = new ArtifactGenerationWorkflowService();
