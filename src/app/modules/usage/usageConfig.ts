import { z } from "zod";
import { parseEnvironment } from "../../../config/environment.js";

export type ModelUnitCost = { inputPerMillion: number; outputPerMillion: number };

// Cloudflare neurons per million tokens.
const DEFAULT_UNIT_COSTS: Record<string, ModelUnitCost> = {
    "@cf/google/gemma-4-26b-a4b-it": { inputPerMillion: 9_091, outputPerMillion: 27_273 },
    "@cf/openai/gpt-oss-120b": { inputPerMillion: 31_818, outputPerMillion: 68_182 },
};

const orDefault = <T extends z.ZodType>(schema: T) => z.preprocess(value => (value === "" ? undefined : value), schema);
const rate = z.number().nonnegative();

const usageSchema = z.object({
    AI_GENERATION_ENABLED: orDefault(z.stringbool().default(true)),
    AI_DAILY_UNIT_BUDGET: orDefault(z.coerce.number().nonnegative().default(9_000)),
    AI_MODEL_UNIT_COSTS: orDefault(z.string().transform((text, context): unknown => {
        try {
            return JSON.parse(text);
        } catch {
            context.addIssue({ code: "custom", message: "must be JSON" });
            return z.NEVER;
        }
    }).pipe(
        z.record(z.string(), z.object({ inputPerMillion: rate, outputPerMillion: rate }))
            .refine(costs => Object.keys(costs).length > 0),
    ).optional()),
});

export type UsageConfig = { generationEnabled: boolean; dailyUnitBudget: number; modelUnitCosts: Record<string, ModelUnitCost> };

export function readUsageConfig(input: NodeJS.ProcessEnv = process.env): UsageConfig {
    const parsed = parseEnvironment(usageSchema, input);
    return {
        generationEnabled: parsed.AI_GENERATION_ENABLED,
        dailyUnitBudget: parsed.AI_DAILY_UNIT_BUDGET,
        modelUnitCosts: parsed.AI_MODEL_UNIT_COSTS ?? DEFAULT_UNIT_COSTS,
    };
}
