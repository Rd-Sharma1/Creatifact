import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../../db/index.js";
import {
    artifactRequestChangeSetTable,
    artifactRequestTable,
    artifactRequestTypeTable,
    artifactTable,
    changeSetTable,
    repository,
    user_repository,
} from "../../../db/schema.js";
import { ARTIFACT_TYPES, type ArtifactRequestScope, type ArtifactRequestStatus, type ArtifactType } from "../../../domain/types.js";
import { effectiveStatus } from "./requestExpiry.js";
import { willRetryGeneration } from "./ArtifactGenerationRetryService.js";
import { momentHeadline, type ActivityCommit } from "../repository/activity/RepositoryActivityService.js";

export const artifactRequestHistoryQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    cursor: z.string().min(1).max(200).optional(),
});

export type ArtifactRequestHistoryQuery = z.infer<typeof artifactRequestHistoryQuerySchema>;

/** `createdAtKey` is Postgres's own text for the timestamp, so the cursor keeps its microseconds. */
export type HistoryCursor = { createdAtKey: string; id: string };

const TIMESTAMP_KEY = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?$/;
const uuidSchema = z.uuid();

export function encodeHistoryCursor(cursor: HistoryCursor): string {
    return Buffer.from(`${cursor.createdAtKey}|${cursor.id}`, "utf8").toString("base64url");
}

/** Returns null for anything that is not a cursor this endpoint issued. */
export function decodeHistoryCursor(value: string): HistoryCursor | null {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    const separator = decoded.lastIndexOf("|");
    if (separator < 0) return null;
    const createdAtKey = decoded.slice(0, separator);
    const id = decoded.slice(separator + 1);
    if (!TIMESTAMP_KEY.test(createdAtKey) || !uuidSchema.safeParse(id).success) return null;
    return { createdAtKey, id };
}

export type ArtifactRequestHistoryItem = {
    id: string;
    repository: { id: string; owner: string; name: string };
    scope: ArtifactRequestScope | null;
    artifactTypes: ArtifactType[];
    status: ArtifactRequestStatus;
    willRetry: boolean;
    approvedTypes: ArtifactType[];
    headline: string | null;
    createdAt: Date;
};

function inTypeOrder(types: ArtifactType[]): ArtifactType[] {
    return ARTIFACT_TYPES.filter(type => types.includes(type));
}

/** Newest first across every repository the user can still access; ties on createdAt are ordered by id. */
export async function listArtifactRequestHistory(
    userId: string,
    query: { limit: number; cursor: HistoryCursor | null },
    database: typeof db = db,
): Promise<{ items: ArtifactRequestHistoryItem[]; nextCursor: string | null }> {
    const rows = await database
        .select({
            id: artifactRequestTable.id,
            repositoryId: repository.id,
            owner: repository.owner,
            name: repository.name,
            scope: artifactRequestTable.scope,
            status: artifactRequestTable.status,
            generationRetryExhaustedAt: artifactRequestTable.generationRetryExhaustedAt,
            createdAt: artifactRequestTable.createdAt,
            createdAtKey: sql<string>`${artifactRequestTable.createdAt}::text`,
        })
        .from(artifactRequestTable)
        .innerJoin(user_repository, and(
            eq(user_repository.repositoryId, artifactRequestTable.repositoryId),
            eq(user_repository.userId, userId),
        ))
        .innerJoin(repository, eq(repository.id, artifactRequestTable.repositoryId))
        .where(query.cursor
            ? sql`(${artifactRequestTable.createdAt}, ${artifactRequestTable.id}) < (${query.cursor.createdAtKey}::timestamp, ${query.cursor.id}::uuid)`
            : undefined)
        .orderBy(desc(artifactRequestTable.createdAt), desc(artifactRequestTable.id))
        .limit(query.limit + 1);

    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    const nextCursor = rows.length > query.limit && last ? encodeHistoryCursor({ createdAtKey: last.createdAtKey, id: last.id }) : null;
    if (page.length === 0) return { items: [], nextCursor: null };

    const ids = page.map(row => row.id);
    const [requestedTypes, approved, newestTargets] = await Promise.all([
        database.select({ artifactRequestId: artifactRequestTypeTable.artifactRequestId, type: artifactRequestTypeTable.type })
            .from(artifactRequestTypeTable)
            .where(inArray(artifactRequestTypeTable.artifactRequestId, ids)),
        database.selectDistinct({ artifactRequestId: artifactTable.artifactRequestId, type: artifactTable.type })
            .from(artifactTable)
            .where(inArray(artifactTable.artifactRequestId, ids)),
        database.selectDistinctOn([artifactRequestChangeSetTable.artifactRequestId], {
            artifactRequestId: artifactRequestChangeSetTable.artifactRequestId,
            commits: changeSetTable.commits,
        })
            .from(artifactRequestChangeSetTable)
            .innerJoin(changeSetTable, eq(changeSetTable.id, artifactRequestChangeSetTable.changeSetId))
            .where(and(inArray(artifactRequestChangeSetTable.artifactRequestId, ids), eq(artifactRequestChangeSetTable.role, "TARGET")))
            .orderBy(artifactRequestChangeSetTable.artifactRequestId, desc(changeSetTable.occurredAt), desc(changeSetTable.id)),
    ]);

    const typesFor = (list: Array<{ artifactRequestId: string; type: ArtifactType }>, id: string) =>
        inTypeOrder(list.filter(item => item.artifactRequestId === id).map(item => item.type));
    const headlines = new Map(newestTargets.map(target => [
        target.artifactRequestId,
        momentHeadline(target.commits.map((commit): ActivityCommit => ({
            sha: commit.sha,
            message: commit.message,
            timestamp: commit.timestamp,
        }))),
    ]));

    return {
        items: page.map(row => ({
            id: row.id,
            repository: { id: row.repositoryId, owner: row.owner, name: row.name },
            scope: row.scope,
            artifactTypes: typesFor(requestedTypes, row.id),
            status: effectiveStatus(row),
            willRetry: willRetryGeneration(row),
            approvedTypes: typesFor(approved, row.id),
            headline: headlines.get(row.id) ?? null,
            createdAt: row.createdAt,
        })),
        nextCursor,
    };
}
