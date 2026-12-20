import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "../../../db/index.js";
import { artifactRequestTable } from "../../../db/schema.js";
import type { ArtifactRequestStatus } from "../../../domain/types.js";

// Longer than the longest wait before a requeue (15 minutes). A request still FAILED after this is not coming back.
const RETRY_STALE_MS = 30 * 60_000;

/** Whether a failed request is still waiting for another try. */
export function willRetryGeneration(
    request: { status: ArtifactRequestStatus; generationRetryExhaustedAt: Date | null; updatedAt: Date },
    now: Date = new Date(),
): boolean {
    return request.status === "FAILED"
        && request.generationRetryExhaustedAt === null
        && now.getTime() - request.updatedAt.getTime() < RETRY_STALE_MS;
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

    // Conditional per row: a request that left FAILED since it was loaded is skipped, not requeued.
    async requeue(ids: string[]): Promise<RequeuedGenerationRequest[]> {
        const requeued: RequeuedGenerationRequest[] = [];
        for (const id of ids) {
            const [updated] = await this.database.update(artifactRequestTable)
                .set({
                    status: "PENDING",
                    generationRetryAttempts: sql`${artifactRequestTable.generationRetryAttempts} + 1`,
                    updatedAt: new Date(),
                })
                .where(and(eq(artifactRequestTable.id, id), eq(artifactRequestTable.status, "FAILED")))
                .returning({ attempt: artifactRequestTable.generationRetryAttempts });
            if (updated) requeued.push({ artifactRequestId: id, attempt: updated.attempt });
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
}

export const artifactGenerationRetryService = new ArtifactGenerationRetryService();
