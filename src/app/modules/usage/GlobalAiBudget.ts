import { ApplicationError } from "../../common/errors.js";
import { writeLog, type LogSeverity, type StructuredLogFields } from "../../common/logger.js";
import { AiUsageRepository, startOfUtcDay, type AiUsageReader } from "./AiUsageRepository.js";
import { readUsageConfig, type UsageConfig } from "./usageConfig.js";

export type BudgetStatus = { paused: false } | { paused: true; reason: "DISABLED" | "BUDGET"; resumesAt: Date | null };

/** Not a transient failure, so a paused run is not retried. */
export class GenerationPausedError extends ApplicationError {
    constructor(resumesAt: Date | null) {
        super("GENERATION_PAUSED", 503, "Drafting is paused right now. Please try again later.", {
            resumesAt: resumesAt?.toISOString() ?? null,
        });
    }
}

export interface AiBudgetGuard {
    assertAvailable(): Promise<void>;
}

/** The app-wide daily AI limit and off switch. Calls already running can pass the limit slightly. */
export class GlobalAiBudget implements AiBudgetGuard {
    private announcedPause: string | undefined;

    constructor(
        private readonly config: Pick<UsageConfig, "generationEnabled" | "dailyUnitBudget">,
        private readonly usage: AiUsageReader,
        private readonly logger: (severity: LogSeverity, event: string, fields?: StructuredLogFields) => void = writeLog,
    ) {}

    async check(now: Date = new Date()): Promise<BudgetStatus> {
        if (!this.config.generationEnabled) return this.pause("DISABLED", null);
        const unitsUsed = await this.usage.unitsUsedToday(now);
        if (unitsUsed >= this.config.dailyUnitBudget) {
            return this.pause("BUDGET", new Date(startOfUtcDay(now).getTime() + 24 * 60 * 60_000), unitsUsed);
        }
        this.announcedPause = undefined;
        return { paused: false };
    }

    async assertAvailable(): Promise<void> {
        const status = await this.check();
        if (status.paused) throw new GenerationPausedError(status.resumesAt);
    }

    private pause(reason: "DISABLED" | "BUDGET", resumesAt: Date | null, unitsUsed?: number): BudgetStatus {
        const pause = `${reason}:${resumesAt?.toISOString()}`;
        if (this.announcedPause !== pause) {
            this.announcedPause = pause;
            this.logger("warn", "usage.global_budget.paused", {
                reason,
                resumesAt: resumesAt?.toISOString() ?? null,
                unitsUsed,
                dailyUnitBudget: this.config.dailyUnitBudget,
            });
        }
        return { paused: true, reason, resumesAt };
    }
}

const config = readUsageConfig();
export const globalAiBudget = new GlobalAiBudget(config, new AiUsageRepository(config.modelUnitCosts));
