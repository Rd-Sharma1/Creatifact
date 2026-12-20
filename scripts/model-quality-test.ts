/**
 * Compares LLMs on Creatifact's real drafting prompt, evidence builder and exact-quote check.
 *
 *   node --env-file=<env file> --import tsx scripts/model-quality-test.ts --out <dir> [--models a,b] [--cases 3] [--type X_POST] [--quote-hint] [--style-hint] [--thinking]
 *     [--only 0,4,7] [--concurrency 4] [--label name] [--review <results.json>]
 *
 * Sends code from the PUBLIC repos listed below to each provider. Never add a private repo: the Gemini free tier may
 * use what it is sent. The AI review call is stubbed out; every other validation rule is the app's own.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { z } from "zod";
import type { ArtifactGenerationContext, ArtifactType, ChangeSet, GenerationCandidateInput } from "../src/domain/types.js";

// The generator imports the database module. Point it nowhere, so this script can never touch a real database.
process.env.DATABASE_URL = "postgresql://unused:unused@127.0.0.1:1/unused";
const { OpenRouterCandidateGenerator } = await import("../src/app/modules/artifact-generation/OpenRouterCandidateGenerator.js");
const { CandidateValidator, CandidateValidationError } = await import("../src/app/modules/artifact-generation/CandidateValidator.js");
const { evidenceBuilder } = await import("../src/app/modules/artifact-generation/EvidenceBuilder.js");
const { GeminiClient } = await import("../src/app/modules/llm/GeminiClient.js");
const { githubCompareResponseSchema } = await import("../src/app/modules/github/compareTypes.js");

const OWNER = "Rd-Sharma1";
const CASES: ReadonlyArray<readonly [repo: string, sha: string]> = [
    ["Creatifact", "0e2bd7b6"], ["DevSnippet", "7bb88603"], ["pockettech-agent", "06d5b414"],
    ["Imposter", "27b16fb4"], ["notesApp", "f30949f4"], ["Creatifact", "3fe6d7d8"],
    ["DevSnippet", "db1e8c3e"], ["pockettech-agent", "cf9cc653"], ["Imposter", "9bc41343"],
    ["notesApp", "193ccb90"], ["Creatifact", "25bf17a6"], ["DevSnippet", "1431048a"],
    ["pockettech-agent", "65600ee6"], ["Creatifact", "a7b656e8"], ["Creatifact", "46083c38"],
];

/** The one prompt change under test. Models otherwise shorten, join or re-punctuate the text they quote. */
const QUOTE_HINT = [
    "Copy each quote character for character from ONE line of the evidence, preferably a commit message.",
    "Never join separate lines, never shorten with an ellipsis, never change straight quotes to curly quotes, and leave out a leading + or - diff marker.",
    "A short exact quote of 4-12 words is better than a long one.",
].join(" ");

/** Written from the owner's blind ratings: coverage, value and product voice matter more than patch detail. */
const STYLE_HINT = [
    "Write like a polished product update: natural, confident and easy to read, in two or three full sentences.",
    "First work out everything this work delivers, and cover each significant change instead of picking one small detail.",
    "Lead with what people can now do or what works better, then how it works if that adds interest. Say what the work is a foundation for only when the evidence shows it.",
    "Use plain words a reader outside the project understands. Leave out environment variables, function names, file names, logging and other internals unless they are the point of the work.",
    "Do not repeat the commit message, and never use an unexplained internal name or metaphor from it.",
    // An unescaped double quote ends the JSON string early, and Gemma then emits whitespace until max_tokens.
    "Inside the post text, use single quotes for any on-screen label and never double quotes.",
    "Quotes belong only in the evidence fields. Never put ChangeSet IDs or other identifiers in the post text.",
].join(" ");

type Usage = { input: number; output: number };
type CompleteJsonInput = { system: string; user: string; maxOutputTokens: number; schema: z.ZodType };
type ModelSpec = {
    id: string;
    /** Cloudflare neurons per million tokens. Absent for Gemini. */
    neurons?: { input: number; output: number };
    /** Extra output room for reasoning tokens, which count against max_tokens. */
    reasoningHeadroom?: number;
    body?: Record<string, unknown>;
};

const MODELS: Record<string, ModelSpec> = {
    gemma: {
        id: "@cf/google/gemma-4-26b-a4b-it",
        neurons: { input: 9_091, output: 27_273 },
        body: { chat_template_kwargs: { enable_thinking: false } },
    },
    "gpt-oss": {
        id: "@cf/openai/gpt-oss-120b",
        neurons: { input: 31_818, output: 68_182 },
        reasoningHeadroom: 1_500,
        body: { reasoning_effort: "low" },
    },
    "glm-4.7": {
        id: "@cf/zai-org/glm-4.7-flash",
        neurons: { input: 5_500, output: 36_400 },
        body: { chat_template_kwargs: { enable_thinking: false } },
    },
    gemini: { id: process.env.GEMINI_GENERATION_MODEL ?? "gemini-3-flash-preview" },
};

class RunError extends Error {
    constructor(readonly code: string, message: string, readonly raw?: string) {
        super(message);
    }
}

/** Cloudflare's JSON grammar rejects string formats and patterns. The app's Zod check still enforces them on the result. */
function cloudflareSchema(schema: z.ZodType): unknown {
    return JSON.parse(JSON.stringify(z.toJSONSchema(schema), (key, value) => (key === "format" || key === "pattern" ? undefined : value)));
}

async function cloudflareJson(spec: ModelSpec, input: CompleteJsonInput, onUsage: (usage: Usage) => void): Promise<unknown> {
    const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions`,
        {
            method: "POST",
            headers: { authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN}`, "content-type": "application/json" },
            body: JSON.stringify({
                model: spec.id,
                messages: [{ role: "system", content: input.system }, { role: "user", content: input.user }],
                max_tokens: input.maxOutputTokens + (spec.reasoningHeadroom ?? 0),
                response_format: { type: "json_schema", json_schema: { name: "result", schema: cloudflareSchema(input.schema) } },
                ...spec.body,
            }),
            signal: AbortSignal.timeout(90_000),
        },
    );
    const text = await response.text();
    if (!response.ok) throw new RunError(`HTTP_${response.status}`, text.slice(0, 300));
    const body = JSON.parse(text);
    onUsage({ input: body.usage?.prompt_tokens ?? 0, output: body.usage?.completion_tokens ?? 0 });
    const choice = body.choices?.[0];
    const content: string = choice?.message?.content ?? "";
    if (!content) throw new RunError("EMPTY_CONTENT", `finish_reason=${choice?.finish_reason}`);
    let output: unknown;
    try {
        output = JSON.parse(content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
    } catch {
        throw new RunError("INVALID_JSON", `finish_reason=${choice?.finish_reason}`, content);
    }
    const parsed = input.schema.safeParse(output);
    if (!parsed.success) throw new RunError("SCHEMA_MISMATCH", z.prettifyError(parsed.error), content);
    return parsed.data;
}

async function github(path: string): Promise<unknown> {
    const response = await fetch(`https://api.github.com/repos/${OWNER}/${path}`, {
        headers: process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {},
    });
    if (!response.ok) throw new Error(`GitHub ${response.status} for ${path}`);
    return response.json();
}

async function loadCase(repo: string, sha: string): Promise<{ key: string; title: string; context: ArtifactGenerationContext }> {
    const meta = z.object({ private: z.boolean() }).parse(await github(repo));
    if (meta.private) throw new Error(`${repo} is private; only public repos may be used here`);
    const commit = z.object({ sha: z.string(), parents: z.array(z.object({ sha: z.string() })).min(1) })
        .parse(await github(`${repo}/commits/${sha}`));
    const base = commit.parents[0]!.sha;
    const compare = githubCompareResponseSchema.parse(await github(`${repo}/compare/${base}...${commit.sha}`));
    const changeSet: ChangeSet = {
        id: randomUUID(),
        repositoryId: randomUUID(),
        base,
        head: commit.sha,
        basehead: `${base}...${commit.sha}`,
        commits: (compare.commits ?? []).map(item => ({
            sha: item.sha,
            message: item.commit.message,
            author: { name: item.commit.author?.name ?? null, username: item.author?.login ?? null },
            timestamp: item.commit.author?.date ?? null,
            url: item.html_url,
        })),
        changes: (compare.files ?? []).map(file => ({
            filename: file.filename,
            previousFilename: file.previous_filename ?? null,
            status: file.status,
            additions: file.additions,
            deletions: file.deletions,
            changes: file.changes,
            patch: file.patch ?? null,
        })),
        createdAt: new Date(compare.commits?.[0]?.commit.author?.date ?? Date.now()),
    };
    const changeSets = [{ role: "TARGET" as const, changeSet }];
    return {
        key: `${repo}@${sha}`,
        title: changeSet.commits[0]?.message.split("\n")[0] ?? sha,
        context: {
            artifactRequest: { id: randomUUID(), instructions: null, scope: { type: "LATEST" } },
            repository: { id: changeSet.repositoryId, owner: OWNER, name: repo },
            requestedArtifactTypes: [],
            changeSets,
            evidence: evidenceBuilder.build(changeSets),
        },
    };
}

type Verdict = { candidate: GenerationCandidateInput; accepted: boolean; code?: string };

async function runOne(spec: ModelSpec, type: ArtifactType, context: ArtifactGenerationContext) {
    let usage: Usage = { input: 0, output: 0 };
    const verdicts: Verdict[] = [];
    const approveAll = {
        completeJson: async () => ({ factuallySupported: true, followsInstructions: true, safe: true, sufficientEvidence: true, reasons: [] }),
    };
    const realValidator = new CandidateValidator(approveAll as never);
    // Record rejections here instead of throwing, so the generator never writes telemetry.
    const validator = {
        validate: async (input: Parameters<typeof realValidator.validate>[0]) => {
            try {
                const references = await realValidator.validate(input);
                verdicts.push({ candidate: input.candidate, accepted: true });
                return references;
            } catch (error) {
                if (!(error instanceof CandidateValidationError)) throw error;
                verdicts.push({ candidate: input.candidate, accepted: false, code: error.validationCode });
                return [];
            }
        },
    };
    const provider = spec.neurons
        ? { completeJson: (input: CompleteJsonInput) => cloudflareJson(spec, input, value => { usage = value; }) }
        : new GeminiClient(process.env.GEMINI_API_KEY, fetch, 90_000, {
              record: async run => { usage = { input: run.inputTokens ?? 0, output: run.outputTokens ?? 0 }; },
          });
    const client = {
        completeJson: (input: CompleteJsonInput) =>
            provider.completeJson({
                ...input,
                system: [input.system, ...(values["quote-hint"] ? [QUOTE_HINT] : []), ...(values["style-hint"] ? [STYLE_HINT] : [])].join(" "),
            } as never),
    };
    const started = performance.now();
    let error: { code: string; message: string; raw?: string } | undefined;
    for (let attempt = 0; ; attempt++) {
        try {
            error = undefined;
            await new OpenRouterCandidateGenerator(type, client as never, validator).generate(context);
        } catch (caught) {
            const failure = caught as { code?: string; diagnosticCode?: string; providerStatus?: number; message: string; raw?: string };
            const code = failure.providerStatus && failure.diagnosticCode === "HTTP_ERROR"
                ? `HTTP_${failure.providerStatus}`
                : failure.diagnosticCode ?? failure.code ?? "UNEXPECTED";
            error = { code, message: failure.message, ...(failure.raw ? { raw: failure.raw } : {}) };
        }
        // Rate limits and overloads say nothing about quality, so wait and try again twice.
        if (!error || !/^HTTP_(429|5\d\d)$/.test(error.code) || attempt === 2) break;
        await new Promise(resolve => setTimeout(resolve, 8_000 * (attempt + 1)));
    }
    const neurons = spec.neurons ? (usage.input * spec.neurons.input + usage.output * spec.neurons.output) / 1e6 : null;
    return { usable: verdicts.some(item => item.accepted), verdicts, error, usage, neurons, seconds: (performance.now() - started) / 1000 };
}

const { values } = parseArgs({
    options: {
        out: { type: "string" },
        models: { type: "string", default: Object.keys(MODELS).join(",") },
        cases: { type: "string", default: String(CASES.length) },
        type: { type: "string", default: "X_POST" },
        "quote-hint": { type: "boolean", default: false },
        "style-hint": { type: "boolean", default: false },
        thinking: { type: "boolean", default: false },
        only: { type: "string" },
        concurrency: { type: "string", default: "4" },
        label: { type: "string", default: "" },
        review: { type: "string" },
    },
});
if (!values.out) throw new Error("--out <dir> is required");
const type = z.enum(["X_POST", "LINKEDIN_POST"]).parse(values.type);
if (values.thinking) {
    Object.assign(MODELS.gemma!, { reasoningHeadroom: 3_000, body: { chat_template_kwargs: { enable_thinking: true } } });
}
const names = values.models.split(",");
for (const name of names) if (!MODELS[name]) throw new Error(`Unknown model "${name}". Known: ${Object.keys(MODELS).join(", ")}`);

/** Reviews one accepted draft per case, then the same draft with an invented result added, using the app's own reviewer. */
async function reviewDrafts(file: string): Promise<void> {
    const spec = MODELS[names[0]!]!;
    const rows = JSON.parse(await readFile(file, "utf8")) as Array<{ model: string; case: string; evidence: string; verdicts: Verdict[] }>;
    const drafts = rows.filter(row => row.model === names[0]).flatMap(row => {
        const accepted = row.verdicts.find(item => item.accepted);
        return accepted ? [{ ...row, candidate: accepted.candidate }] : [];
    }).slice(0, Number(values.cases));
    let neurons = 0;
    const client = {
        completeJson: (input: CompleteJsonInput) => cloudflareJson(spec, input, usage => {
            neurons += (usage.input * spec.neurons!.input + usage.output * spec.neurons!.output) / 1e6;
        }),
    };
    const review = async (row: (typeof drafts)[number], planted: string): Promise<string> => {
        try {
            await new CandidateValidator(client as never).validate({
                type: "LINKEDIN_POST", // The longer limit, so a planted sentence is judged on its facts and not its length.
                instructions: null,
                candidate: { ...row.candidate, content: `${row.candidate.content}${planted}` },
                evidence: [{ changeSetId: row.candidate.claims[0]!.evidence[0]!.changeSetId, role: "TARGET", text: row.evidence }],
            });
            return "approved";
        } catch (error) {
            return error instanceof CandidateValidationError ? error.validationCode : (error as { code?: string }).code ?? "UNEXPECTED";
        }
    };
    const reviewed = await Promise.all(drafts.map(async row => ({
        case: row.case,
        asWritten: await review(row, ""),
        withInventedClaim: await review(row, " Early users report pages loading 40% faster."),
    })));
    console.table(reviewed);
    console.log(`neurons: ${Math.round(neurons)}`);
}

if (values.review) {
    await reviewDrafts(values.review);
    process.exit(0);
}

const only = values.only?.split(",").map(Number);
const selected = only ? CASES.filter((_, index) => only.includes(index)) : CASES.slice(0, Number(values.cases));
const cases = await Promise.all(selected.map(([repo, sha]) => loadCase(repo, sha)));
const perModel = await Promise.all(names.map(async name => {
    const results: Array<{ model: string; case: string; title: string; evidence: string } & Awaited<ReturnType<typeof runOne>>> = [];
    const queue = [...cases];
    await Promise.all(Array.from({ length: Number(values.concurrency) }, async () => {
        for (let item = queue.shift(); item; item = queue.shift()) {
            const result = await runOne(MODELS[name]!, type, item.context);
            results.push({ model: name, case: item.key, title: item.title, evidence: item.context.evidence[0]?.text ?? "", ...result });
        }
    }));
    return results;
}));

const results = perModel.flat();
await mkdir(values.out, { recursive: true });
await writeFile(`${values.out}/${type}${values["quote-hint"] ? "-hint" : ""}${values.label}.json`, JSON.stringify(results, null, 2));

console.table(names.map(name => {
    const rows = results.filter(row => row.model === name);
    const verdicts = rows.flatMap(row => row.verdicts);
    const total = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((sum, row) => sum + pick(row), 0);
    return {
        model: name,
        usable: `${rows.filter(row => row.usable).length}/${rows.length}`,
        drafts: `${verdicts.filter(item => item.accepted).length}/${verdicts.length}`,
        avgIn: Math.round(total(row => row.usage.input) / rows.length),
        avgOut: Math.round(total(row => row.usage.output) / rows.length),
        avgSeconds: (total(row => row.seconds) / rows.length).toFixed(1),
        neurons: rows[0]?.neurons === null ? "-" : Math.round(total(row => row.neurons ?? 0)),
    };
}));
for (const row of results.filter(item => !item.usable)) {
    console.log(`${row.model} ${row.case}: ${row.error ? `${row.error.code} ${row.error.message.slice(0, 160)}` : row.verdicts.map(item => item.code).join(", ")}`);
}
