import { gte, sql } from "drizzle-orm";
import { db } from "../../../db/index.js";
import { aiRunTable } from "../../../db/schema.js";
import type { ModelUnitCost } from "./usageConfig.js";

/** One model's usage. The token counts cover only the calls for which the provider reported no units. */
export type ModelUsage = { model: string | null; reportedUnits: number; unpricedInputTokens: number; unpricedOutputTokens: number };

export interface AiUsageReader {
    unitsUsedToday(now: Date): Promise<number>;
}

export function startOfUtcDay(now: Date): Date {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Prefers the provider's own figure. Other calls cost tokens times the model's rate, or the highest rate if it has none. */
export function totalUnits(usage: ModelUsage[], costs: Record<string, ModelUnitCost>): number {
    const rates = Object.values(costs);
    const highest: ModelUnitCost = {
        inputPerMillion: Math.max(...rates.map(item => item.inputPerMillion)),
        outputPerMillion: Math.max(...rates.map(item => item.outputPerMillion)),
    };
    return usage.reduce((sum, item) => {
        const cost = (item.model !== null && Object.hasOwn(costs, item.model) ? costs[item.model] : undefined) ?? highest;
        return sum + item.reportedUnits
            + (item.unpricedInputTokens * cost.inputPerMillion + item.unpricedOutputTokens * cost.outputPerMillion) / 1_000_000;
    }, 0);
}

export class AiUsageRepository implements AiUsageReader {
    constructor(private readonly costs: Record<string, ModelUnitCost>, private readonly database: typeof db = db) {}

    async unitsUsedToday(now: Date): Promise<number> {
        const unpriced = sql`filter (where ${aiRunTable.usageUnits} is null)`;
        const usage = await this.database
            .select({
                model: aiRunTable.model,
                reportedUnits: sql`coalesce(sum(${aiRunTable.usageUnits}), 0)`.mapWith(Number),
                unpricedInputTokens: sql`coalesce(sum(${aiRunTable.inputTokens}) ${unpriced}, 0)`.mapWith(Number),
                unpricedOutputTokens: sql`coalesce(sum(${aiRunTable.outputTokens}) ${unpriced}, 0)`.mapWith(Number),
            })
            .from(aiRunTable)
            .where(gte(aiRunTable.startedAt, startOfUtcDay(now)))
            .groupBy(aiRunTable.model);
        return totalUnits(usage, this.costs);
    }
}
