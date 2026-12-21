export type UsageLimit = "DAILY" | "MONTHLY" | "CONCURRENT";

export type UserLimits = { perDay: number; perMonth: number; concurrent: number };

/** One user's recent requests. Both lists are sorted oldest first. */
export type UserUsage = {
    /** Creation times, within the last 30 days, of requests that count against the user. */
    counted: Date[];
    /** When each request still in progress stops being in progress, at the latest. */
    inProgressUntil: Date[];
};

/** `resetsAt` is null when the limit is 0, so no slot will ever free. */
export type UsageDecision = { allowed: true } | { allowed: false; limit: UsageLimit; resetsAt: Date | null };

const DAY_MS = 24 * 60 * 60_000;
export const DAILY_WINDOW_MS = DAY_MS;
export const MONTHLY_WINDOW_MS = 30 * DAY_MS;

/**
 * Whether the user may start another draft. Windows are rolling, so a slot frees when the request that filled it
 * becomes 24 hours (or 30 days) old. When several limits are reached, the one that frees last is reported.
 */
export function evaluate(usage: UserUsage, limits: UserLimits, now: Date): UsageDecision {
    const blocked: Array<{ limit: UsageLimit; resetsAt: Date | null }> = [];
    const windowed = (limit: UsageLimit, allowance: number, windowMs: number) => {
        const inWindow = usage.counted.filter(createdAt => now.getTime() - createdAt.getTime() < windowMs);
        if (inWindow.length < allowance) return;
        // Enough of the oldest must leave the window to bring the count below the allowance.
        const freeing = allowance > 0 ? inWindow[inWindow.length - allowance] : undefined;
        blocked.push({ limit, resetsAt: freeing ? new Date(freeing.getTime() + windowMs) : null });
    };
    windowed("DAILY", limits.perDay, DAILY_WINDOW_MS);
    windowed("MONTHLY", limits.perMonth, MONTHLY_WINDOW_MS);
    if (usage.inProgressUntil.length >= limits.concurrent) {
        const freeing = limits.concurrent > 0 ? usage.inProgressUntil[usage.inProgressUntil.length - limits.concurrent] : undefined;
        blocked.push({ limit: "CONCURRENT", resetsAt: freeing ?? null });
    }
    const freesAt = (resetsAt: Date | null) => resetsAt?.getTime() ?? Number.POSITIVE_INFINITY;
    const last = blocked.sort((left, right) => freesAt(right.resetsAt) - freesAt(left.resetsAt))[0];
    return last ? { allowed: false, ...last } : { allowed: true };
}
