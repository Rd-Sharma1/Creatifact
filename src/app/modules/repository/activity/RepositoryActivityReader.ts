import { and, asc, desc, eq, gte, lt, sql } from "drizzle-orm";
import { db } from "../../../../db/index.js";
import { changeSetTable, repository, user_repository } from "../../../../db/schema.js";
import type { ActivityChangeSetRow, ActivityCommit } from "./RepositoryActivityService.js";
import { MAX_ACTIVITY_MOMENTS } from "./RepositoryActivityService.js";

export type InstantBounds = { fromInclusive: Date; toExclusive: Date };

export type RepositoryActivitySummaryRow = { id: string; moments: number; commits: number; lastActivityAt: Date | null };

export class RepositoryActivityReader {
    constructor(private readonly database: typeof db = db) {}

    async repository(repositoryId: string): Promise<{ id: string; owner: string; name: string } | undefined> {
        const [found] = await this.database.select({ id: repository.id, owner: repository.owner, name: repository.name })
            .from(repository)
            .where(eq(repository.id, repositoryId));
        return found;
    }

    /** Newest first, at most one more than the cap so the caller can tell the result was truncated. */
    async changeSets(repositoryId: string, bounds: InstantBounds): Promise<ActivityChangeSetRow[]> {
        const rows = await this.database
            .select({
                id: changeSetTable.id,
                occurredAt: changeSetTable.occurredAt,
                filenames: sql<string[]>`coalesce((
                    select jsonb_agg(change_item.value ->> 'filename')
                    from jsonb_array_elements(${changeSetTable.changes}) as change_item(value)
                ), '[]'::jsonb)`,
                additions: sql<number>`coalesce((
                    select sum(coalesce((change_item.value ->> 'additions')::int, 0))
                    from jsonb_array_elements(${changeSetTable.changes}) as change_item(value)
                ), 0)::int`,
                deletions: sql<number>`coalesce((
                    select sum(coalesce((change_item.value ->> 'deletions')::int, 0))
                    from jsonb_array_elements(${changeSetTable.changes}) as change_item(value)
                ), 0)::int`,
                commits: sql<ActivityCommit[]>`coalesce((
                    select jsonb_agg(jsonb_build_object(
                        'sha', commit_item.value ->> 'sha',
                        'message', commit_item.value ->> 'message',
                        'timestamp', commit_item.value ->> 'timestamp'
                    ) order by commit_item.ordinality)
                    from jsonb_array_elements(${changeSetTable.commits}) with ordinality as commit_item(value, ordinality)
                ), '[]'::jsonb)`,
            })
            .from(changeSetTable)
            .where(and(
                eq(changeSetTable.repositoryId, repositoryId),
                gte(changeSetTable.occurredAt, bounds.fromInclusive),
                lt(changeSetTable.occurredAt, bounds.toExclusive),
            ))
            .orderBy(desc(changeSetTable.occurredAt), desc(changeSetTable.id))
            .limit(MAX_ACTIVITY_MOMENTS + 1);

        return rows.map(row => ({
            ...row,
            filenames: (row.filenames ?? []).filter((name): name is string => typeof name === "string"),
            commits: (row.commits ?? []).map(commit => ({
                sha: commit.sha ?? "",
                message: commit.message ?? "",
                timestamp: commit.timestamp ?? null,
            })),
        }));
    }

    /** Every repository the user is authorized for, with ChangeSet and commit counts inside the bounds. */
    async summary(userId: string, bounds: InstantBounds): Promise<RepositoryActivitySummaryRow[]> {
        return this.database
            .select({
                id: repository.id,
                moments: sql<number>`count(${changeSetTable.id})::int`,
                commits: sql<number>`coalesce(sum(jsonb_array_length(${changeSetTable.commits})), 0)::int`,
                lastActivityAt: sql<Date | null>`max(${changeSetTable.occurredAt})`.mapWith(changeSetTable.occurredAt),
            })
            .from(user_repository)
            .innerJoin(repository, eq(repository.id, user_repository.repositoryId))
            .leftJoin(changeSetTable, and(
                eq(changeSetTable.repositoryId, repository.id),
                gte(changeSetTable.occurredAt, bounds.fromInclusive),
                lt(changeSetTable.occurredAt, bounds.toExclusive),
            ))
            .where(eq(user_repository.userId, userId))
            .groupBy(repository.id, repository.owner, repository.name)
            .orderBy(asc(repository.owner), asc(repository.name), asc(repository.id));
    }
}

export const repositoryActivityReader = new RepositoryActivityReader();
