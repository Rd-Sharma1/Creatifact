import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { GeminiClient, GeminiError } from "./GeminiClient.js";

const outputSchema = z.object({ value: z.string() });
const noTelemetry = { record: async () => {} };

describe("GeminiClient", () => {
    it("uses Gemini Flash request semantics and Gemini env names", async () => {
        const previousApiKey = process.env.GEMINI_API_KEY;
        const previousModel = process.env.GEMINI_GENERATION_MODEL;
        process.env.GEMINI_API_KEY = "test-key";
        process.env.GEMINI_GENERATION_MODEL = "gemini-3-flash-preview";
        let requestUrl: string | undefined;
        let requestBody: Record<string, unknown> | undefined;
        const fakeFetch: typeof fetch = async (input, init) => {
            requestUrl = String(input);
            requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return new Response(
                JSON.stringify({
                    candidates: [{ content: { parts: [{ text: JSON.stringify({ value: "ok" }) }] } }],
                    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 },
                }),
                { status: 200 },
            );
        };
        try {
            const result = await new GeminiClient(undefined, fakeFetch, 1000, noTelemetry).completeJson({
                task: "generation",
                system: "system",
                user: "user",
                maxOutputTokens: 100,
                schema: outputSchema,
            });
            assert.deepEqual(result, { value: "ok" });
            assert.equal(
                requestUrl,
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=test-key",
            );
            const generationConfig = (requestBody as Record<string, unknown> | undefined)?.generationConfig as
                | Record<string, unknown>
                | undefined;
            assert.equal(generationConfig?.responseMimeType, "application/json");
            assert.equal(generationConfig?.maxOutputTokens, 100);
            // Gemini's responseSchema rejects standard JSON Schema ($schema, const, ...); responseJsonSchema accepts it.
            assert.ok(generationConfig?.responseJsonSchema);
            assert.equal("responseSchema" in (generationConfig ?? {}), false);
            assert.ok(Array.isArray((requestBody as Record<string, unknown> | undefined)?.contents));
        } finally {
            if (previousApiKey === undefined) delete process.env.GEMINI_API_KEY;
            else process.env.GEMINI_API_KEY = previousApiKey;
            if (previousModel === undefined) delete process.env.GEMINI_GENERATION_MODEL;
            else process.env.GEMINI_GENERATION_MODEL = previousModel;
        }
    });

    it("supports legacy OPENROUTER_* env names while keeping Gemini JSON output", async () => {
        const previousApiKey = process.env.OPENROUTER_API_KEY;
        const previousModel = process.env.OPENROUTER_GENERATION_MODEL;
        process.env.OPENROUTER_API_KEY = "legacy-key";
        process.env.OPENROUTER_GENERATION_MODEL = "gemini-3-flash-preview";
        let requestUrl: string | undefined;
        let requestBody: Record<string, unknown> | undefined;
        const fakeFetch: typeof fetch = async (input, init) => {
            requestUrl = String(input);
            requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return new Response(
                JSON.stringify({
                    candidates: [{ content: { parts: [{ text: JSON.stringify({ value: "ok" }) }] } }],
                    usageMetadata: { promptTokenCount: 7, candidatesTokenCount: 3, totalTokenCount: 10 },
                }),
                { status: 200 },
            );
        };
        try {
            const result = await new GeminiClient("legacy-key", fakeFetch, 1000, noTelemetry).completeJson({
                task: "generation",
                system: "system",
                user: "user",
                maxOutputTokens: 120,
                schema: outputSchema,
            });
            assert.deepEqual(result, { value: "ok" });
            assert.equal(
                requestUrl,
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=legacy-key",
            );
            const generationConfig = (requestBody as Record<string, unknown> | undefined)?.generationConfig as
                | Record<string, unknown>
                | undefined;
            assert.equal(generationConfig?.maxOutputTokens, 120);
            assert.equal(generationConfig?.responseMimeType, "application/json");
        } finally {
            if (previousApiKey === undefined) delete process.env.OPENROUTER_API_KEY;
            else process.env.OPENROUTER_API_KEY = previousApiKey;
            if (previousModel === undefined) delete process.env.OPENROUTER_GENERATION_MODEL;
            else process.env.OPENROUTER_GENERATION_MODEL = previousModel;
        }
    });

    it("surfaces provider status without exposing response body or key", async () => {
        const fakeFetch: typeof fetch = async () => new Response("private provider body", { status: 429 });
        const records: import("./AiRunTelemetry.js").AiRunRecord[] = [];
        const client = new GeminiClient("secret-test-key", fakeFetch, 1000, {
            record: async record => {
                records.push(record);
            },
        });
        await assert.rejects(
            client.completeJson({ task: "scope", system: "s", user: "u", maxOutputTokens: 50, schema: outputSchema }),
            error =>
                error instanceof GeminiError &&
                error.providerStatus === 429 &&
                error.diagnosticCode === "HTTP_ERROR" &&
                error.status === 503 &&
                !error.message.includes("secret-test-key"),
        );
        assert.equal(records[0]?.outcome, "FAILED");
        assert.equal(records[0]?.failureCategory, "UPSTREAM");
    });

    it("retries 503 overload responses with backoff and then succeeds", async () => {
        const statuses = [503, 503];
        let calls = 0;
        const fakeFetch: typeof fetch = async () => {
            calls += 1;
            const status = statuses.shift();
            if (status) return new Response("overloaded", { status });
            return new Response(
                JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ value: "ok" }) }] } }] }),
                { status: 200 },
            );
        };
        const client = new GeminiClient("key", fakeFetch, 1000, noTelemetry, [0, 0, 0]);
        const result = await client.completeJson({ task: "scope", system: "s", user: "u", maxOutputTokens: 50, schema: outputSchema });
        assert.deepEqual(result, { value: "ok" });
        assert.equal(calls, 3);
    });

    it("stops retrying 503 responses once the retry budget is exhausted", async () => {
        let calls = 0;
        const fakeFetch: typeof fetch = async () => {
            calls += 1;
            return new Response("overloaded", { status: 503 });
        };
        const client = new GeminiClient("key", fakeFetch, 1000, noTelemetry, [0, 0]);
        await assert.rejects(
            client.completeJson({ task: "scope", system: "s", user: "u", maxOutputTokens: 50, schema: outputSchema }),
            error => error instanceof GeminiError && error.diagnosticCode === "HTTP_ERROR" && error.providerStatus === 503,
        );
        assert.equal(calls, 3);
    });

    it("does not retry non-503 error responses", async () => {
        let calls = 0;
        const fakeFetch: typeof fetch = async () => {
            calls += 1;
            return new Response("bad request", { status: 400 });
        };
        const client = new GeminiClient("key", fakeFetch, 1000, noTelemetry, [0, 0, 0]);
        await assert.rejects(
            client.completeJson({ task: "scope", system: "s", user: "u", maxOutputTokens: 50, schema: outputSchema }),
            error => error instanceof GeminiError && error.providerStatus === 400,
        );
        assert.equal(calls, 1);
    });

    it("classifies request failures and timeouts with fixed diagnostic codes", async () => {
        const requestFailure = new GeminiClient(
            "key",
            async () => {
                throw new Error("sensitive network detail");
            },
            1000,
            noTelemetry,
        );
        await assert.rejects(
            requestFailure.completeJson({
                task: "scope",
                system: "s",
                user: "u",
                maxOutputTokens: 50,
                schema: outputSchema,
            }),
            error =>
                error instanceof GeminiError &&
                error.diagnosticCode === "REQUEST_FAILED" &&
                !error.message.includes("sensitive network detail"),
        );

        const timeout = new GeminiClient(
            "key",
            async () => {
                throw new DOMException("sensitive timeout detail", "TimeoutError");
            },
            1000,
            noTelemetry,
        );
        await assert.rejects(
            timeout.completeJson({ task: "scope", system: "s", user: "u", maxOutputTokens: 50, schema: outputSchema }),
            error => error instanceof GeminiError && error.diagnosticCode === "REQUEST_TIMEOUT",
        );
    });

    it("classifies malformed provider output without exposing its body", async () => {
        const client = new GeminiClient(
            "key",
            async () => new Response("not-json", { status: 200 }),
            1000,
            noTelemetry,
        );
        await assert.rejects(
            client.completeJson({ task: "scope", system: "s", user: "u", maxOutputTokens: 50, schema: outputSchema }),
            error =>
                error instanceof GeminiError &&
                error.diagnosticCode === "OUTPUT_PARSING_ERROR" &&
                !error.message.includes("not-json"),
        );
    });

    it("records safe generation metadata and provider usage without prompt or response content", async () => {
        const previousModel = process.env.OPENROUTER_GENERATION_MODEL;
        process.env.OPENROUTER_GENERATION_MODEL = "test/model";
        const records: import("./AiRunTelemetry.js").AiRunRecord[] = [];
        const fakeFetch: typeof fetch = async () =>
            new Response(
                JSON.stringify({
                    choices: [{ message: { content: JSON.stringify({ value: "generated secret-looking content" }) } }],
                    usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20, cost: 0.001 },
                }),
                { status: 200 },
            );
        try {
            const client = new GeminiClient("test-key", fakeFetch, 1000, {
                record: async record => {
                    records.push(record);
                },
            });
            await client.completeJson({
                task: "generation",
                system: "private prompt",
                user: "private patch",
                maxOutputTokens: 100,
                schema: outputSchema,
                telemetry: {
                    correlationId: "d01ae1f4-e3e2-413b-a765-13f4756b1385",
                    artifactRequestId: "b4687374-d4d8-4df1-b795-71d7cf34a550",
                    operation: "generation",
                    promptVersion: "candidate-generation.v1",
                    workflowRunId: "inngest-run-abc",
                    retryAttempt: 1,
                },
            });
            assert.equal(records.length, 1);
            assert.equal(records[0]?.outcome, "SUCCEEDED");
            assert.equal(records[0]?.inputTokens, 12);
            assert.equal(records[0]?.outputTokens, 8);
            assert.equal(records[0]?.totalTokens, 20);
            assert.equal(records[0]?.cost, 0.001);
            assert.equal(records[0]?.workflowRunId, "inngest-run-abc");
            assert.equal(records[0]?.retryAttempt, 1);
            assert.equal(JSON.stringify(records[0]).includes("private patch"), false);
            assert.equal(JSON.stringify(records[0]).includes("generated secret-looking content"), false);
        } finally {
            if (previousModel === undefined) delete process.env.OPENROUTER_GENERATION_MODEL;
            else process.env.OPENROUTER_GENERATION_MODEL = previousModel;
        }
    });

    it("does not fail a successful call when telemetry persistence fails", async () => {
        const previousModel = process.env.OPENROUTER_GENERATION_MODEL;
        process.env.OPENROUTER_GENERATION_MODEL = "test/model";
        const fakeFetch: typeof fetch = async () =>
            new Response(
                JSON.stringify({
                    choices: [{ message: { content: JSON.stringify({ value: "ok" }) } }],
                }),
                { status: 200 },
            );
        try {
            const client = new GeminiClient("test-key", fakeFetch, 1000, {
                record: async () => {
                    throw new Error("telemetry unavailable");
                },
            });
            assert.deepEqual(
                await client.completeJson({
                    task: "generation",
                    system: "s",
                    user: "u",
                    maxOutputTokens: 100,
                    schema: outputSchema,
                }),
                { value: "ok" },
            );
        } finally {
            if (previousModel === undefined) delete process.env.OPENROUTER_GENERATION_MODEL;
            else process.env.OPENROUTER_GENERATION_MODEL = previousModel;
        }
    });

    it("records evaluator rejection codes without storing evaluator details", async () => {
        const previousModel = process.env.OPENROUTER_GENERATION_MODEL;
        process.env.OPENROUTER_GENERATION_MODEL = "test/model";
        const records: import("./AiRunTelemetry.js").AiRunRecord[] = [];
        const fakeFetch: typeof fetch = async () =>
            new Response(
                JSON.stringify({
                    choices: [{ message: { content: JSON.stringify({ value: "rejected" }) } }],
                }),
                { status: 200 },
            );
        try {
            const client = new GeminiClient("test-key", fakeFetch, 1000, {
                record: async record => {
                    records.push(record);
                },
            });
            await client.completeJson({
                task: "generation",
                system: "s",
                user: "u",
                maxOutputTokens: 100,
                schema: outputSchema,
                telemetry: {
                    operation: "evaluation",
                    promptVersion: "candidate-evaluation.v1",
                    validationFailureCodes: () => ["FACTUAL_SUPPORT"],
                },
            });
            assert.equal(records[0]?.outcome, "REJECTED");
            assert.equal(records[0]?.failureCategory, "VALIDATION");
            assert.deepEqual(records[0]?.validationFailureCodes, ["FACTUAL_SUPPORT"]);
        } finally {
            if (previousModel === undefined) delete process.env.OPENROUTER_GENERATION_MODEL;
            else process.env.OPENROUTER_GENERATION_MODEL = previousModel;
        }
    });
});
