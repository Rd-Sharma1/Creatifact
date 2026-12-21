import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { ConfigurationError } from "../../common/errors.js";
import { isTransientGenerationFailure } from "../artifact-generation/generationFailure.js";
import type { AiRunRecord } from "./AiRunTelemetry.js";
import { CloudflareClient, type CloudflareSettings } from "./CloudflareClient.js";
import { GeminiClient } from "./GeminiClient.js";
import { LlmProviderError } from "./LlmClient.js";
import { createLlmClient } from "./llmProvider.js";

const settings: CloudflareSettings = {
    accountId: "account", apiToken: "secret-token", generationModel: "@cf/test/generation", scopeModel: "@cf/test/scope", reasoningTokens: 0,
};
// `format` is also a property name here, to show that only the schema keyword is removed.
const schema = z.object({ id: z.uuid(), format: z.string() });
const answer = { id: "b4687374-d4d8-4df1-b795-71d7cf34a550", format: "ok" };
const prompt = { task: "generation" as const, system: "private system", user: "private patch", maxOutputTokens: 100, schema };

const reply = (content: string | null, finishReason = "stop") => new Response(JSON.stringify({
    choices: [{ message: { content }, finish_reason: finishReason }],
    usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20, neurons: 0.3 },
}));

function makeClient(respond: () => Response | Promise<Response>, overrides: Partial<CloudflareSettings> = {}) {
    const calls: { url: string; headers: Record<string, string>; body: Record<string, any> }[] = [];
    const records: AiRunRecord[] = [];
    const client = new CloudflareClient({ ...settings, ...overrides }, async (url, init) => {
        calls.push({ url: String(url), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) });
        return respond();
    }, 1_000, { record: async record => { records.push(record); } }, [0, 0]);
    return { client, calls, records };
}

describe("CloudflareClient", () => {
    it("sends the documented request and returns the checked JSON", async () => {
        const { client, calls, records } = makeClient(() => reply(JSON.stringify(answer)));
        assert.deepEqual(await client.completeJson(prompt), answer);

        const [call] = calls;
        assert.equal(call?.url, "https://api.cloudflare.com/client/v4/accounts/account/ai/v1/chat/completions");
        assert.equal(call?.headers.authorization, "Bearer secret-token");
        assert.equal(call?.body.model, "@cf/test/generation");
        assert.equal(call?.body.max_tokens, 100);
        assert.deepEqual(call?.body.chat_template_kwargs, { enable_thinking: false });
        assert.deepEqual(call?.body.messages.map((message: { role: string }) => message.role), ["system", "user"]);
        const { properties } = call?.body.response_format.json_schema.schema;
        assert.deepEqual(properties, { id: { type: "string" }, format: { type: "string" } });

        assert.equal(records.length, 1);
        assert.equal(records[0]?.outcome, "SUCCEEDED");
        assert.deepEqual([records[0]?.inputTokens, records[0]?.outputTokens, records[0]?.totalTokens], [12, 8, 20]);
        assert.equal(records[0]?.usageUnits, 0.3);
        assert.doesNotMatch(JSON.stringify(records), /private|secret-token/);
    });

    it("uses the scope model for scope calls and adds room for reasoning when it is on", async () => {
        const { client, calls } = makeClient(() => reply(JSON.stringify(answer)), { reasoningTokens: 3_000 });
        await client.completeJson({ ...prompt, task: "scope" });
        assert.equal(calls[0]?.body.model, "@cf/test/scope");
        assert.equal(calls[0]?.body.max_tokens, 3_100);
        assert.deepEqual(calls[0]?.body.chat_template_kwargs, { enable_thinking: true });
    });

    it("treats empty, cut-off and off-schema answers as unusable output and still records their tokens", async () => {
        for (const respond of [
            () => reply(null),
            () => reply("", "length"),
            () => reply('{"id": "b46', "length"),
            () => reply(JSON.stringify({ ...answer, id: "not-a-uuid" })),
        ]) {
            const { client, records } = makeClient(respond);
            await assert.rejects(client.completeJson(prompt), error => {
                assert.ok(error instanceof LlmProviderError);
                assert.equal(error.diagnosticCode, "OUTPUT_PARSING_ERROR");
                assert.equal(isTransientGenerationFailure(error, 0), true);
                assert.equal(isTransientGenerationFailure(error, 1), false);
                return true;
            });
            assert.equal(records[0]?.failureCategory, "OUTPUT_SCHEMA");
            assert.equal(records[0]?.totalTokens, 20);
        }
    });

    it("retries 503 in-process but leaves 429, 500 and a retired model (410) to the caller", async () => {
        for (const [status, expectedCalls, transient] of [[503, 3, true], [429, 1, true], [500, 1, true], [410, 1, false]] as const) {
            const { client, calls } = makeClient(() => new Response("private provider body", { status }));
            await assert.rejects(client.completeJson(prompt), error => {
                assert.ok(error instanceof LlmProviderError);
                assert.equal(error.provider, "Cloudflare");
                assert.equal(error.providerStatus, status);
                assert.equal(isTransientGenerationFailure(error, 1), transient);
                assert.doesNotMatch(error.message, /private|secret-token/);
                return true;
            });
            assert.equal(calls.length, expectedCalls, String(status));
        }
    });

    it("reports a timeout while reading the body as a timeout", async () => {
        const { client } = makeClient(() => new Response(new ReadableStream({
            start: controller => controller.error(new DOMException("timed out", "TimeoutError")),
        })));
        await assert.rejects(client.completeJson(prompt), error =>
            error instanceof LlmProviderError && error.diagnosticCode === "REQUEST_TIMEOUT" && error.providerStatus === undefined);
    });

    it("stops a running call, and starts no new one, once the caller's signal is aborted", async () => {
        const controller = new AbortController();
        const hanging = new CloudflareClient(settings, (_url, init) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        }), 60_000, { record: async () => {} });
        const running = assert.rejects(hanging.completeJson({ ...prompt, signal: controller.signal }), LlmProviderError);
        controller.abort();
        await running;

        const { client, calls } = makeClient(() => reply(JSON.stringify(answer)));
        await assert.rejects(client.completeJson({ ...prompt, signal: controller.signal }), LlmProviderError);
        assert.equal(calls.length, 0);
    });

    it("names the missing variables without calling Cloudflare", async () => {
        const { client, calls } = makeClient(() => reply("{}"), { apiToken: undefined, generationModel: undefined });
        await assert.rejects(client.completeJson(prompt), error => {
            assert.ok(error instanceof ConfigurationError);
            assert.deepEqual(error.details, { variables: ["CLOUDFLARE_API_TOKEN", "LLM_GENERATION_MODEL"] });
            return true;
        });
        assert.equal(calls.length, 0);
    });
});

describe("createLlmClient", () => {
    it("keeps Gemini by default, switches on LLM_PROVIDER and rejects unknown providers", () => {
        assert.ok(createLlmClient({}) instanceof GeminiClient);
        assert.ok(createLlmClient({ LLM_PROVIDER: "" }) instanceof GeminiClient);
        assert.ok(createLlmClient({ LLM_PROVIDER: "cloudflare" }) instanceof CloudflareClient);
        assert.throws(() => createLlmClient({ LLM_PROVIDER: "other" }), ConfigurationError);
    });
});
