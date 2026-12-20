import { z } from "zod";
import { ConfigurationError } from "../app/common/errors.js";

const optionalString = <T extends z.ZodType>(schema: T) =>
    z.preprocess(value => (value === "" ? undefined : value), schema.optional());
const postgresUrlSchema = z.url().refine(value => ["postgres:", "postgresql:"].includes(new URL(value).protocol));

const boundedCount = (fallback: number, max: number) =>
    z.preprocess(value => (value === "" ? undefined : value), z.coerce.number().int().min(0).max(max).default(fallback));

// One request runs at most (1 + GENERATION_STEP_RETRIES) x (1 + GENERATION_MAX_REQUEUES) times.
const generationRetrySchema = z.object({
    GENERATION_STEP_RETRIES: boundedCount(1, 5),
    GENERATION_MAX_REQUEUES: boundedCount(2, 5),
    // Extra generations for a platform whose drafts were all rejected; 0 turns this off.
    GENERATION_FRESH_ATTEMPTS: boundedCount(1, 5),
});

export const environmentSchema = z.object({
    ...generationRetrySchema.shape,
    PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
    DATABASE_URL: optionalString(postgresUrlSchema),
    TEST_DATABASE_URL: optionalString(postgresUrlSchema),
    PREFLIGHT_DATABASE_URL: optionalString(postgresUrlSchema),
    INNGEST_EVENT_KEY: optionalString(z.string().min(1)),
    INNGEST_SIGNING_KEY: optionalString(z.string().min(1)),
    GITHUB_APP_ID: optionalString(
        z
            .string()
            .regex(/^\d+$/)
            .refine(value => BigInt(value) <= BigInt(Number.MAX_SAFE_INTEGER)),
    ),
    GITHUB_APP_SLUG: optionalString(z.string().min(1)),
    GITHUB_APP_CLIENT_ID: optionalString(z.string().min(1)),
    GITHUB_APP_CLIENT_SECRET: optionalString(z.string().min(1)),
    GITHUB_APP_CALLBACK_URL: optionalString(z.url()),
    GITHUB_PRIVATE_KEY: optionalString(z.string().min(1)),
    GITHUB_WEBHOOK_SECRET: optionalString(z.string().min(1)),
    APP_ORIGIN: optionalString(z.url()),
    AUTH_COOKIE_SECURE: optionalString(z.enum(["true", "false"])),
    GEMINI_API_KEY: optionalString(z.string().min(1)),
    GEMINI_GENERATION_MODEL: optionalString(z.string().min(1)),
    GEMINI_SCOPE_MODEL: optionalString(z.string().min(1)),
    LLM_API_KEY: optionalString(z.string().min(1)),
    LLM_GENERATION_MODEL: optionalString(z.string().min(1)),
    LLM_SCOPE_MODEL: optionalString(z.string().min(1)),
    OPENROUTER_API_KEY: optionalString(z.string().min(1)),
    OPENROUTER_GENERATION_MODEL: optionalString(z.string().min(1)),
    OPENROUTER_SCOPE_MODEL: optionalString(z.string().min(1)),
});

export type Environment = z.infer<typeof environmentSchema>;

export type GenerationRetryLimits = { stepRetries: 0 | 1 | 2 | 3 | 4 | 5; maxRequeues: number; freshAttempts: number };

export function readGenerationRetryLimits(input: NodeJS.ProcessEnv = process.env): GenerationRetryLimits {
    const limits = parseEnvironment(generationRetrySchema, input);
    return {
        stepRetries: limits.GENERATION_STEP_RETRIES as GenerationRetryLimits["stepRetries"],
        maxRequeues: limits.GENERATION_MAX_REQUEUES,
        freshAttempts: limits.GENERATION_FRESH_ATTEMPTS,
    };
}

export function readEnvironment(input: NodeJS.ProcessEnv = process.env): Environment {
    return parseEnvironment(environmentSchema, input);
}

function parseEnvironment<T>(schema: z.ZodType<T>, input: NodeJS.ProcessEnv): T {
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
        throw new ConfigurationError({
            issues: parsed.error.issues.map(issue => ({ path: issue.path.map(String).join("."), code: issue.code })),
        });
    }
    return parsed.data;
}
