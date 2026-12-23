import { and, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import { changeSetTable } from "../../../../db/schema.js";
import type { ArtifactRequestScope, ChangeSet } from "../../../../domain/types.js";
import { addDays, daysSinceMonday, zonedDate, zonedDayBounds } from "../../../common/timeZone.js";

export type ScopeDateBounds = {
    fromInclusive: Date;
    toExclusive: Date;
};

export type ScopedChangeSet = Pick<ChangeSet, "id" | "repositoryId" | "occurredAt">;

const MAX_SCOPE_MATCHES = 200;

export interface ChangeSetScopeStore {
    findOccurredBetween(repositoryId: string, bounds: ScopeDateBounds): Promise<ScopedChangeSet[]>;
    findLatest(repositoryId: string): Promise<ScopedChangeSet | undefined>;
    findByIds(repositoryId: string, ids: string[]): Promise<ScopedChangeSet[]>;
}

export type DateScope = Exclude<ArtifactRequestScope, { type: "LATEST" } | { type: "CHANGE_SETS" }>;

/** Calendar days resolved in the caller's time zone (D2). */
function getZonedScopeDateBounds(scope: DateScope, now: Date, timeZone: string): ScopeDateBounds {
    const today = zonedDate(now, timeZone);
    const weekStart = addDays(today, -daysSinceMonday(today));

    switch (scope.type) {
        case "TODAY":
            return zonedDayBounds(today, today, timeZone);
        case "YESTERDAY": {
            const yesterday = addDays(today, -1);
            return zonedDayBounds(yesterday, yesterday, timeZone);
        }
        case "THIS_WEEK":
            return zonedDayBounds(weekStart, addDays(weekStart, 6), timeZone);
        case "LAST_WEEK":
            return zonedDayBounds(addDays(weekStart, -7), addDays(weekStart, -1), timeZone);
        case "DATE_RANGE":
            return zonedDayBounds(scope.from, scope.to, timeZone);
    }
}

/** Without a time zone, calendar days are the server's local days (the behaviour before D2). */
export function getScopeDateBounds(scope: DateScope, now = new Date(), timeZone?: string): ScopeDateBounds {
    if (timeZone) return getZonedScopeDateBounds(scope, now, timeZone);

    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tomorrowStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);

    switch (scope.type) {
        case "TODAY":
            return { fromInclusive: todayStart, toExclusive: tomorrowStart };
        case "YESTERDAY":
            return {
                fromInclusive: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1),
                toExclusive: todayStart,
            };
        case "THIS_WEEK": {
            const daysSinceMonday = (now.getDay() + 6) % 7;
            const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysSinceMonday);
            return { fromInclusive: weekStart, toExclusive: new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7) };
        }
        case "LAST_WEEK": {
            const daysSinceMonday = (now.getDay() + 6) % 7;
            const thisWeekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysSinceMonday);
            const lastWeekStart = new Date(thisWeekStart.getFullYear(), thisWeekStart.getMonth(), thisWeekStart.getDate() - 7);
            return { fromInclusive: lastWeekStart, toExclusive: thisWeekStart };
        }
        case "DATE_RANGE": {
            const from = scope.from.split("-").map(Number);
            const to = scope.to.split("-").map(Number);
            return {
                fromInclusive: new Date(from[0]!, from[1]! - 1, from[2]!),
                toExclusive: new Date(to[0]!, to[1]! - 1, to[2]! + 1),
            };
        }
    }
}

class DrizzleChangeSetScopeStore implements ChangeSetScopeStore {
    async findOccurredBetween(repositoryId: string, bounds: ScopeDateBounds): Promise<ScopedChangeSet[]> {
        return db
            .select({ id: changeSetTable.id, repositoryId: changeSetTable.repositoryId, occurredAt: changeSetTable.occurredAt })
            .from(changeSetTable)
            .where(
                and(
                    eq(changeSetTable.repositoryId, repositoryId),
                    gte(changeSetTable.occurredAt, bounds.fromInclusive),
                    lt(changeSetTable.occurredAt, bounds.toExclusive),
                ),
            )
            .orderBy(desc(changeSetTable.occurredAt), desc(changeSetTable.id))
            .limit(MAX_SCOPE_MATCHES);
    }

    async findLatest(repositoryId: string): Promise<ScopedChangeSet | undefined> {
        const [latest] = await db
            .select({ id: changeSetTable.id, repositoryId: changeSetTable.repositoryId, occurredAt: changeSetTable.occurredAt })
            .from(changeSetTable)
            .where(eq(changeSetTable.repositoryId, repositoryId))
            .orderBy(desc(changeSetTable.occurredAt), desc(changeSetTable.id))
            .limit(1);
        return latest;
    }

    async findByIds(repositoryId: string, ids: string[]): Promise<ScopedChangeSet[]> {
        if (ids.length === 0) return [];
        return db
            .select({ id: changeSetTable.id, repositoryId: changeSetTable.repositoryId, occurredAt: changeSetTable.occurredAt })
            .from(changeSetTable)
            .where(and(eq(changeSetTable.repositoryId, repositoryId), inArray(changeSetTable.id, ids)));
    }
}

export class ScopeResolver {
    constructor(private readonly store: ChangeSetScopeStore = new DrizzleChangeSetScopeStore()) {}

    async resolve(repositoryId: string, scope: ArtifactRequestScope, now = new Date(), timeZone?: string): Promise<ScopedChangeSet[]> {
        if (scope.type === "LATEST") {
            const latest = await this.store.findLatest(repositoryId);
            return latest ? [latest] : [];
        }

        const changeSets = scope.type === "CHANGE_SETS"
            ? await this.store.findByIds(repositoryId, scope.changeSetIds)
            : await this.store.findOccurredBetween(repositoryId, getScopeDateBounds(scope, now, timeZone));
        return [...changeSets].sort(
            (left, right) => left.occurredAt.getTime() - right.occurredAt.getTime() || left.id.localeCompare(right.id),
        );
    }
}

export const scopeResolver = new ScopeResolver();
