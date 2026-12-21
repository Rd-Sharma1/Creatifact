import { and, eq, gt, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { db } from "../../../db/index.js";
import { artifactRequestTable } from "../../../db/schema.js";
import type { ArtifactRequestStatus } from "../../../domain/types.js";
import { expiresAt, expiryCutoff } from "./requestExpiry.js";

/** Whether a failed request is still waiting for another try. */
export function willRetryGeneration(
    request: { status: ArtifactRequestStatus; generationRetryExhaustedAt: Date | null; createdAt: Date },
    now: Date = new Date(),
): boolean {
    return request.status === "FAILED"
        && request.generationRetryExhaustedAt === null
        && now < expiresAt(request.createdAt);
}

export type RequeuedGenerationRequest = { artifactRequestId: string; attempt: number };

export interface ArtifactGenerationRetryStore {
    failedRetryAttempts(id: string): Promise<number | null>;
    requeue(ids: string[]): Promise<RequeuedGenerationRequest[]>;
    markExhausted(ids: string[]): Promise<void>;
}

export class ArtifactGenerationRetryService implements ArtifactGenerationRetryStore {
    constructor(private readonly database: typeof db = db) {}

    // Retry attempts of a request that is FAILED and not yet exhausted; null when it is neither.
    async failedRetryAttempts(id: string): Promise<number | null> {
        const [row] = await this.database.select({ attempts: artifactRequestTable.generationRetryAttempts })
            .from(artifactRequestTable)
            .where(and(
                eq(artifactRequestTable.id, id),
                eq(artifactRequestTable.status, "FAILED"),
                isNull(artifactRequestTable.generationRetryExhaustedAt),
            ));
        return row?.attempts ?? null;
    }

    // Conditional per row: a request that left FAILED since it was loaded is skipped, and an expired one fails for good.
    async requeue(ids: string[]): Promise<RequeuedGenerationRequest[]> {
        const requeued: RequeuedGenerationRequest[] = [];
        for (const id of ids) {
            const [updated] = await this.database.update(artifactRequestTable)
                .set({
                    status: "PENDING",
                    generationRetryAttempts: sql`${artifactRequestTable.generationRetryAttempts} + 1`,
                    updatedAt: new Date(),
                })
                .where(and(
                    eq(artifactRequestTable.id, id),
                    eq(artifactRequestTable.status, "FAILED"),
                    gt(artifactRequestTable.createdAt, expiryCutoff()),
                ))
                .returning({ attempt: artifactRequestTable.generationRetryAttempts });
            if (updated) requeued.push({ artifactRequestId: id, attempt: updated.attempt });
            else await this.markExhausted([id]);
        }
        return requeued;
    }

    async markExhausted(ids: string[]): Promise<void> {
        for (const id of ids) {
            await this.database.update(artifactRequestTable)
                .set({ generationRetryExhaustedAt: new Date() })
                .where(and(
                    eq(artifactRequestTable.id, id),
                    eq(artifactRequestTable.status, "FAILED"),
                    isNull(artifactRequestTable.generationRetryExhaustedAt),
                ));
        }
    }

    /** Ends an unfinished or failed request with no retries left. Completed requests are left alone. */
    async failForGood(id: string): Promise<void> {
        await this.database.update(artifactRequestTable)
            .set({ status: "FAILED", generationRetryExhaustedAt: new Date(), updatedAt: new Date() })
            .where(and(
                eq(artifactRequestTable.id, id),
                ne(artifactRequestTable.status, "COMPLETED"),
                isNull(artifactRequestTable.generationRetryExhaustedAt),
            ));
    }

    /** Ends every expired request that is still open, and returns how many there were. */
    async expireStale(now: Date = new Date()): Promise<number> {
        const expired = await this.database.update(artifactRequestTable)
            .set({ status: "FAILED", generationRetryExhaustedAt: now, updatedAt: now })
            .where(and(
                lte(artifactRequestTable.createdAt, expiryCutoff(now)),
                or(
                    inArray(artifactRequestTable.status, ["PENDING", "GENERATING"]),
                    and(eq(artifactRequestTable.status, "FAILED"), isNull(artifactRequestTable.generationRetryExhaustedAt)),
                ),
            ))
            .returning({ id: artifactRequestTable.id });
        return expired.length;
    }
}

export const artifactGenerationRetryService = new ArtifactGenerationRetryService();
