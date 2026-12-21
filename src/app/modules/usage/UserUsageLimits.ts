import { and, eq, gt, gte, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { parseEnvironment } from "../../../config/environment.js";
import { db } from "../../../db/index.js";
import { artifactRequestTable } from "../../../db/schema.js";
import { ApplicationError } from "../../common/errors.js";
import { expiresAt, expiryCutoff } from "../artifact-request/requestExpiry.js";
import { evaluate, MONTHLY_WINDOW_MS, type UsageLimit, type UserLimits, type UserUsage } from "./UserUsagePolicy.js";

export class UsageLimitReachedError extends ApplicationError {
    constructor(limit: UsageLimit, resetsAt: Date | null) {
        super("USAGE_LIMIT_REACHED", 429, "You've reached your draft limit for now.", { limit, resetsAt: resetsAt?.toISOString() ?? null });
    }
}

const count = (fallback: number) =>
    z.preprocess(value => (value === "" ? undefined : value), z.coerce.number().int().min(0).max(1_000).default(fallback));
const limitsSchema = z.object({
    FREE_DRAFTS_PER_DAY: count(3),
    FREE_DRAFTS_PER_MONTH: count(10),
    FREE_CONCURRENT_DRAFTS: count(1),
});

export function readUserLimits(input: NodeJS.ProcessEnv = process.env): UserLimits {
    const parsed = parseEnvironment(limitsSchema, input);
    return { perDay: parsed.FREE_DRAFTS_PER_DAY, perMonth: parsed.FREE_DRAFTS_PER_MONTH, concurrent: parsed.FREE_CONCURRENT_DRAFTS };
}

type Database = typeof db;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Reads what counts against a user. A request counts once it completes, or while it can still complete.
 * A request that failed for good, or expired, doesn't count, so a failure costs the user nothing.
 */
export async function readUserUsage(userId: string, database: Database | Transaction, now: Date): Promise<UserUsage> {
    const cutoff = expiryCutoff(now);
    const live = and(gt(artifactRequestTable.createdAt, cutoff), or(
        ne(artifactRequestTable.status, "FAILED"),
        isNull(artifactRequestTable.generationRetryExhaustedAt),
    ));
    const rows = await database.select({ status: artifactRequestTable.status, createdAt: artifactRequestTable.createdAt })
        .from(artifactRequestTable)
        .where(and(
            eq(artifactRequestTable.userId, userId),
            gte(artifactRequestTable.createdAt, new Date(now.getTime() - MONTHLY_WINDOW_MS)),
            or(eq(artifactRequestTable.status, "COMPLETED"), live),
        ))
        .orderBy(artifactRequestTable.createdAt);
    return {
        counted: rows.map(row => row.createdAt),
        // A failed request still waiting for a retry is in progress too.
        inProgressUntil: rows.filter(row => row.status !== "COMPLETED").map(row => expiresAt(row.createdAt)),
    };
}

export interface UserLimitGuard {
    /** A cheap early check, before any AI call. */
    precheck(userId: string): Promise<void>;
    /** The deciding check. Call it inside the transaction that inserts the request. */
    lockAndCheck(userId: string, tx: Transaction): Promise<void>;
}

export class UserUsageLimits implements UserLimitGuard {
    constructor(private readonly limits: UserLimits = readUserLimits(), private readonly database: Database = db) {}

    async precheck(userId: string): Promise<void> {
        await this.check(userId, this.database);
    }

    async lockAndCheck(userId: string, tx: Transaction): Promise<void> {
        // Held until the transaction ends, so a second request from the same user waits and then sees this one.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${userId}))`);
        await this.check(userId, tx);
    }

    private async check(userId: string, database: Database | Transaction): Promise<void> {
        const now = new Date();
        const decision = evaluate(await readUserUsage(userId, database, now), this.limits, now);
        if (!decision.allowed) throw new UsageLimitReachedError(decision.limit, decision.resetsAt);
    }
}

export const userUsageLimits = new UserUsageLimits();
