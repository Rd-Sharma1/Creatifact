import { z } from "zod";
import type { AiRunRecorder } from "./AiRunTelemetry.js";
import { HttpLlmClient, LlmProviderError, type LlmDiagnosticCode, type LlmReply, type LlmPrompt, type LlmTask } from "./LlmClient.js";

const tokenCount = z.number().int().nonnegative().optional();
const completionResponseSchema = z.object({
    choices: z.array(z.object({
        message: z.object({ content: z.string().nullish() }),
        finish_reason: z.string().nullish(),
    })).min(1),
    usage: z.object({
        prompt_tokens: tokenCount,
        completion_tokens: tokenCount,
        total_tokens: tokenCount,
        // Cloudflare's billing unit. Fractional, and not worth failing a good answer over.
        neurons: z.number().nonnegative().optional().catch(undefined),
    }).optional(),
});

export type CloudflareSettings = {
    accountId?: string | undefined;
    apiToken?: string | undefined;
    generationModel?: string | undefined;
    scopeModel?: string | undefined;
    /** Room for the model to reason before answering, on top of the answer's own limit. 0 turns reasoning off. */
    reasoningTokens: number;
};

/**
 * Cloudflare compiles the schema into a grammar and rejects string formats and patterns (HTTP 400).
 * The Zod check on the reply still enforces them.
 */
function grammarSchema(schema: z.ZodType): unknown {
    return JSON.parse(JSON.stringify(z.toJSONSchema(schema), (key, value) =>
        (key === "format" || key === "pattern") && typeof value === "string" ? undefined : value));
}

/** Workers AI through its OpenAI-compatible endpoint. */
export class CloudflareClient extends HttpLlmClient {
    constructor(
        private readonly settings: CloudflareSettings,
        fetcher?: typeof fetch,
        timeoutMs?: number,
        telemetry?: AiRunRecorder,
        overloadRetryDelaysMs?: readonly number[],
    ) {
        super(fetcher, timeoutMs, telemetry, overloadRetryDelaysMs);
    }

    protected getModel(task: LlmTask): string | undefined {
        return task === "scope" ? this.settings.scopeModel : this.settings.generationModel;
    }

    protected missingVariables(task: LlmTask): string[] {
        return [
            ...(this.settings.accountId ? [] : ["CLOUDFLARE_ACCOUNT_ID"]),
            ...(this.settings.apiToken ? [] : ["CLOUDFLARE_API_TOKEN"]),
            ...(this.getModel(task) ? [] : [task === "scope" ? "LLM_SCOPE_MODEL" : "LLM_GENERATION_MODEL"]),
        ];
    }

    protected buildRequest(model: string, input: LlmPrompt) {
        const { accountId = "", apiToken = "", reasoningTokens } = this.settings;
        return {
            url: new URL(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1/chat/completions`),
            headers: { authorization: `Bearer ${apiToken}` },
            body: {
                model,
                messages: [{ role: "system", content: input.system }, { role: "user", content: input.user }],
                max_tokens: input.maxOutputTokens + reasoningTokens,
                response_format: { type: "json_schema", json_schema: { name: "result", schema: grammarSchema(input.schema) } },
                chat_template_kwargs: { enable_thinking: reasoningTokens > 0 },
            },
        };
    }

    protected readReply(response: unknown): LlmReply | null {
        const parsed = completionResponseSchema.safeParse(response);
        const choice = parsed.data?.choices[0];
        if (!choice) return null;
        const usage = parsed.data?.usage;
        return {
            content: choice.message.content ?? null,
            usage: usage && { ...usage, units: usage.neurons },
            finishReason: choice.finish_reason ?? undefined,
        };
    }

    protected providerError(code: LlmDiagnosticCode, status?: number, options?: ErrorOptions): LlmProviderError {
        return new LlmProviderError("Cloudflare", code, status, options);
    }
}
