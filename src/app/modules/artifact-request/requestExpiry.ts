import "dotenv/config";
import { readRequestTtlMs } from "../../../config/environment.js";
import type { ArtifactRequestStatus } from "../../../domain/types.js";

const ttlMs = readRequestTtlMs();

/** When an unfinished request stops being worth drafting. */
export function expiresAt(createdAt: Date): Date {
    return new Date(createdAt.getTime() + ttlMs);
}

/** Requests created at or before this moment have expired. */
export function expiryCutoff(now: Date = new Date()): Date {
    return new Date(now.getTime() - ttlMs);
}

/** An expired request counts as failed straight away, even before its row is updated. */
export function effectiveStatus(
    request: { status: ArtifactRequestStatus; createdAt: Date },
    now: Date = new Date(),
): ArtifactRequestStatus {
    const unfinished = request.status === "PENDING" || request.status === "GENERATING";
    return unfinished && now >= expiresAt(request.createdAt) ? "FAILED" : request.status;
}
