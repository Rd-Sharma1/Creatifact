import { z } from "zod";
import { ConfigurationError, UpstreamProviderError } from "../../common/errors.js";
import { writeLog } from "../../common/logger.js";
import { aiRunTelemetry, type AiFailureCategory, type AiOperation, type AiRunRecorder } from "./AiRunTelemetry.js";

export type LlmTask = "scope" | "generation";

export type LlmPrompt = {
    task: LlmTask;
    system: string;
    user: string;
    maxOutputTokens: number;
    schema: z.ZodType;
    /** Stops a call in progress and prevents new ones, for example once the request has expired. */
    signal?: AbortSignal | undefined;
};

export type LlmRequest<T> = LlmPrompt & {
    schema: z.ZodType<T>;
    telemetry?: {
        correlationId?: string;
        artifactRequestId?: string;
        workflowRunId?: string;
        operation?: AiOperation;
        promptVersion?: string;
        retryAttempt?: number;
        validationFailureCodes?: (output: T) => string[];
    };
};

/** What the rest of the app knows about a language model: ask for JSON, get it back checked against a schema. */
export interface LlmClient {
    completeJson<T>(input: LlmRequest<T>): Promise<T>;
}

export type LlmDiagnosticCode = "HTTP_ERROR" | "REQUEST_TIMEOUT" | "REQUEST_FAILED" | "OUTPUT_PARSING_ERROR";

export class LlmProviderError extends UpstreamProviderError {
    constructor(
        provider: "Gemini" | "Cloudflare",
        readonly diagnosticCode: LlmDiagnosticCode,
        status?: number,
        options?: ErrorOptions,
    ) {
        super(provider, status, options);
    }
}

export type LlmUsage = {
    prompt_tokens?: number | undefined;
    completion_tokens?: number | undefined;
    total_tokens?: number | undefined;
    cost?: number | undefined;
    /** The provider's own billing unit, when it reports one. */
    units?: number | undefined;
};

export type LlmReply = { content: string | null; usage?: LlmUsage | undefined; finishReason?: string | undefined };

/** The call handling every provider shares: timeout, 503 retries, schema check and telemetry. */
export abstract class HttpLlmClient implements LlmClient {
    constructor(
        private readonly fetcher: typeof fetch = fetch,
        private readonly timeoutMs = 45_000,
        private readonly telemetry: AiRunRecorder = aiRunTelemetry,
        // Backoff before each retry of a 503 (model overloaded) response; its length caps the retries.
        private readonly overloadRetryDelaysMs: readonly number[] = [1_000, 2_000, 4_000],
    ) {}

    protected abstract getModel(task: LlmTask): string | undefined;
    /** Names of the variables this call needs but doesn't have. */
    protected abstract missingVariables(task: LlmTask): string[];
    protected abstract buildRequest(model: string, input: LlmPrompt): { url: URL; headers: Record<string, string>; body: unknown };
    /** Returns null when the response doesn't have the provider's documented shape. */
    protected abstract readReply(response: unknown): LlmReply | null;
    protected abstract providerError(code: LlmDiagnosticCode, status?: number, options?: ErrorOptions): LlmProviderError;

    async completeJson<T>(input: LlmRequest<T>): Promise<T> {
        const startedAt = new Date();
        const started = performance.now();
        const model = this.getModel(input.task);
        const operation =
            input.telemetry?.operation ?? (input.task === "scope" ? "scope_interpretation" : "generation");
        let failureCategory: AiFailureCategory = "UNKNOWN";
        let usage: LlmUsage | undefined;
        let outcome: "SUCCEEDED" | "FAILED" | "REJECTED" = "FAILED";
        let validationFailureCodes: string[] = [];
        try {
            const missing = this.missingVariables(input.task);
            if (missing.length > 0 || !model) {
                failureCategory = "CONFIGURATION";
                throw new ConfigurationError({ variables: missing });
            }

            failureCategory = "UPSTREAM";
            const request = this.buildRequest(model, input);
            let response: Response;
            for (let overloadRetry = 0; ; overloadRetry++) {
                try {
                    input.signal?.throwIfAborted();
                    response = await this.fetcher(request.url, {
                        method: "POST",
                        headers: { "content-type": "application/json", ...request.headers },
                        body: JSON.stringify(request.body),
                        signal: AbortSignal.any([AbortSignal.timeout(this.timeoutMs), ...(input.signal ? [input.signal] : [])]),
                    });
                } catch (error) {
                    throw this.requestError(error);
                }

                const retryDelayMs = this.overloadRetryDelaysMs[overloadRetry];
                if (response.status !== 503 || retryDelayMs === undefined) break;
                await response.body?.cancel();
                writeLog("warn", "ai.provider.overloaded_retry", {
                    correlationId: input.telemetry?.correlationId,
                    artifactRequestId: input.telemetry?.artifactRequestId,
                    operation,
                    model,
                    providerStatus: response.status,
                    overloadRetry: overloadRetry + 1,
                    retryDelayMs,
                });
                await new Promise(resolve => setTimeout(resolve, retryDelayMs));
            }

            if (!response.ok) {
                // Every call fails until the configured model is changed, so this must not look like an ordinary error.
                if (response.status === 410) writeLog("error", "ai.provider.model_retired", { model, operation });
                throw this.providerError("HTTP_ERROR", response.status);
            }

            let responseText: string;
            try {
                responseText = await response.text();
            } catch (error) {
                // The time limit also covers the body, so a slow reply ends here rather than as unusable output.
                throw this.requestError(error);
            }

            failureCategory = "OUTPUT_SCHEMA";
            const reply = this.readReply(this.parseJson(responseText, response.status));
            if (!reply) throw this.providerError("OUTPUT_PARSING_ERROR", response.status);
            usage = reply.usage;

            const unusable = (cause?: unknown) => {
                writeLog("warn", "ai.provider.unusable_output", { model, operation, finishReason: reply.finishReason });
                return this.providerError("OUTPUT_PARSING_ERROR", response.status, cause ? { cause } : undefined);
            };
            if (!reply.content) throw unusable();
            let output: unknown;
            try {
                output = JSON.parse(reply.content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
            } catch (error) {
                throw unusable(error);
            }

            const validated = input.schema.safeParse(output);
            if (!validated.success) throw unusable();
            validationFailureCodes = input.telemetry?.validationFailureCodes?.(validated.data) ?? [];
            outcome = validationFailureCodes.length > 0 ? "REJECTED" : "SUCCEEDED";
            return validated.data;
        } finally {
            await this.recordTelemetry({
                correlationId: input.telemetry?.correlationId,
                artifactRequestId: input.telemetry?.artifactRequestId,
                workflowRunId: input.telemetry?.workflowRunId,
                operation,
                model: model ?? null,
                promptVersion: input.telemetry?.promptVersion ?? `${input.task}.unversioned`,
                startedAt,
                durationMs: Math.round(performance.now() - started),
                outcome,
                ...(outcome === "FAILED" ? { failureCategory } : {}),
                ...(outcome === "REJECTED" ? { failureCategory: "VALIDATION" as const } : {}),
                retryAttempt: input.telemetry?.retryAttempt,
                validationFailureCodes,
                inputTokens: usage?.prompt_tokens,
                outputTokens: usage?.completion_tokens,
                totalTokens: usage?.total_tokens,
                cost: usage?.cost,
                usageUnits: usage?.units,
            });
        }
    }

    private requestError(error: unknown): LlmProviderError {
        const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
        return this.providerError(timedOut ? "REQUEST_TIMEOUT" : "REQUEST_FAILED", undefined, { cause: error });
    }

    private parseJson(text: string, status: number): unknown {
        try {
            return JSON.parse(text);
        } catch (error) {
            throw this.providerError("OUTPUT_PARSING_ERROR", status, { cause: error });
        }
    }

    private async recordTelemetry(run: Parameters<AiRunRecorder["record"]>[0]): Promise<void> {
        writeLog(run.outcome === "FAILED" ? "error" : run.outcome === "REJECTED" ? "warn" : "info", "ai.run.finished", {
            correlationId: run.correlationId,
            artifactRequestId: run.artifactRequestId,
            workflowRunId: run.workflowRunId,
            operation: run.operation,
            model: run.model,
            promptVersion: run.promptVersion,
            durationMs: run.durationMs,
            outcome: run.outcome,
            failureCategory: run.failureCategory,
            retryAttempt: run.retryAttempt,
            validationFailureCodes: run.validationFailureCodes?.join(","),
            inputTokens: run.inputTokens,
            outputTokens: run.outputTokens,
            totalTokens: run.totalTokens,
            cost: run.cost,
            usageUnits: run.usageUnits,
        });
        try {
            await this.telemetry.record(run);
        } catch (error) {
            writeLog("error", "ai_run.telemetry_write_failed", {
                correlationId: run.correlationId,
                artifactRequestId: run.artifactRequestId,
                operation: run.operation,
                errorName: error instanceof Error ? error.name : "UnknownError",
            });
        }
    }
}
