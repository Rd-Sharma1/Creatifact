import { desc, eq } from "drizzle-orm";
import type { db } from "../../../db/index.js";
import { aiRunTable } from "../../../db/schema.js";

export type FailureReason = "AI_UNAVAILABLE" | "DRAFTS_REJECTED" | "INTERNAL";

type AiRunOutcome = Pick<typeof aiRunTable.$inferSelect, "workflowRunId" | "retryAttempt" | "outcome" | "failureCategory">;

/** Why a request failed, judged by the AI calls of its last attempt. Runs are newest first. */
export function failureReasonFrom(runs: AiRunOutcome[]): FailureReason {
    const [latest] = runs;
    const lastAttempt = runs.filter(run =>
        run.workflowRunId === latest?.workflowRunId && run.retryAttempt === latest?.retryAttempt);
    // Checked first: a rejected draft is common even in an attempt that only failed because the provider did.
    if (lastAttempt.some(run => run.failureCategory === "UPSTREAM")) return "AI_UNAVAILABLE";
    if (lastAttempt.some(run => run.outcome === "REJECTED")) return "DRAFTS_REJECTED";
    return "INTERNAL";
}

export async function findFailureReason(artifactRequestId: string, database: typeof db): Promise<FailureReason> {
    return failureReasonFrom(await database.select({
        workflowRunId: aiRunTable.workflowRunId,
        retryAttempt: aiRunTable.retryAttempt,
        outcome: aiRunTable.outcome,
        failureCategory: aiRunTable.failureCategory,
    })
        .from(aiRunTable)
        .where(eq(aiRunTable.artifactRequestId, artifactRequestId))
        .orderBy(desc(aiRunTable.startedAt))
        .limit(50));
}
