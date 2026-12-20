import { z } from "zod";
import { firstConfiguredEnv } from "../../../config/environment.js";
import type { AiRunRecorder } from "./AiRunTelemetry.js";
import { HttpLlmClient, LlmProviderError, type LlmDiagnosticCode, type LlmReply, type LlmPrompt, type LlmTask } from "./LlmClient.js";

const completionResponseSchema = z
    .object({
        choices: z
            .array(z.object({ message: z.object({ content: z.string().nullable() }) }))
            .min(1)
            .optional(),
        candidates: z
            .array(
                z.object({
                    content: z
                        .object({
                            parts: z.array(z.object({ text: z.string().nullable().optional() })).min(1),
                        })
                        .optional(),
                }),
            )
            .min(1)
            .optional(),
        usage: z
            .object({
                prompt_tokens: z.number().int().nonnegative().optional(),
                completion_tokens: z.number().int().nonnegative().optional(),
                total_tokens: z.number().int().nonnegative().optional(),
                cost: z.number().nonnegative().optional(),
            })
            .optional(),
        usageMetadata: z
            .object({
                promptTokenCount: z.number().int().nonnegative().optional(),
                candidatesTokenCount: z.number().int().nonnegative().optional(),
                totalTokenCount: z.number().int().nonnegative().optional(),
            })
            .optional(),
    })
    .passthrough();

export class GeminiError extends LlmProviderError {
    constructor(diagnosticCode: LlmDiagnosticCode, status?: number, options?: ErrorOptions) {
        super("Gemini", diagnosticCode, status, options);
    }
}

export class GeminiClient extends HttpLlmClient {
    constructor(
        private readonly apiKey = firstConfiguredEnv("GEMINI_API_KEY", "LLM_API_KEY", "OPENROUTER_API_KEY"),
        fetcher?: typeof fetch,
        timeoutMs?: number,
        telemetry?: AiRunRecorder,
        overloadRetryDelaysMs?: readonly number[],
    ) {
        super(fetcher, timeoutMs, telemetry, overloadRetryDelaysMs);
    }

    protected getModel(task: LlmTask): string {
        const model =
            task === "scope"
                ? firstConfiguredEnv("GEMINI_SCOPE_MODEL", "LLM_SCOPE_MODEL", "OPENROUTER_SCOPE_MODEL")
                : firstConfiguredEnv("GEMINI_GENERATION_MODEL", "LLM_GENERATION_MODEL", "OPENROUTER_GENERATION_MODEL");
        return model ?? "gemini-3-flash-preview";
    }

    protected missingVariables(): string[] {
        return this.apiKey ? [] : ["GEMINI_API_KEY", "LLM_API_KEY", "OPENROUTER_API_KEY"];
    }

    protected buildRequest(model: string, input: LlmPrompt) {
        const url = new URL(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        );
        url.searchParams.set("key", this.apiKey ?? "");
        return {
            url,
            headers: {},
            body: {
                contents: [{ role: "user", parts: [{ text: input.user }] }],
                ...(input.system ? { systemInstruction: { parts: [{ text: input.system }] } } : {}),
                generationConfig: {
                    maxOutputTokens: input.maxOutputTokens,
                    responseMimeType: "application/json",
                    responseJsonSchema: z.toJSONSchema(input.schema),
                    thinkingConfig: { thinkingBudget: 0 },
                },
            },
        };
    }

    protected readReply(response: unknown): LlmReply | null {
        const parsed = completionResponseSchema.safeParse(response);
        if (!parsed.success) return null;
        const { candidates, choices, usage, usageMetadata } = parsed.data;
        const content = candidates
            ? candidates[0]?.content?.parts.map(part => part.text ?? "").join("")
            : choices?.[0]?.message.content;
        return {
            content: content ?? null,
            usage: usage ?? {
                prompt_tokens: usageMetadata?.promptTokenCount,
                completion_tokens: usageMetadata?.candidatesTokenCount,
                total_tokens: usageMetadata?.totalTokenCount,
            },
        };
    }

    protected providerError(code: LlmDiagnosticCode, status?: number, options?: ErrorOptions): GeminiError {
        return new GeminiError(code, status, options);
    }
}
