import { readHistoryImportSettings } from "../../../../config/environment.js";
import { writeLog } from "../../../common/logger.js";
import GithubServices from "../../github/GithubRetrievalService.js";
import { inngest } from "../../inngest/client.js";
import type { HistoryImportRequestedEvent } from "../../inngest/eventSchemas.js";

/** `pushedAt` is undefined when the source doesn't say, as in webhooks. */
export type ConnectedRepository = { repositoryId: string; githubRepoId: number; pushedAt?: string | null | undefined };

type ImportEvent = { name: "repository/history.import.requested"; data: HistoryImportRequestedEvent };

/**
 * Asks for the recent work of newly connected repositories, the most recently pushed ones only.
 * Never throws: signing in and webhooks must work even when this doesn't.
 */
export async function requestHistoryImport(
    installationId: number,
    repositories: ConnectedRepository[],
    dependencies: {
        limit?: number;
        pushTimes?: (installationId: number) => Promise<Map<number, string | null>>;
        send?: (events: ImportEvent[]) => Promise<unknown>;
    } = {},
): Promise<void> {
    try {
        const limit = dependencies.limit ?? readHistoryImportSettings().repositories;
        if (repositories.length === 0 || limit === 0) return;
        let candidates = repositories;
        if (candidates.length > limit && candidates.some(item => item.pushedAt === undefined)) {
            const times = await (dependencies.pushTimes ?? GithubServices.listPushTimes)(installationId);
            candidates = candidates.map(item => ({ ...item, pushedAt: times.get(item.githubRepoId) ?? null }));
        }
        const pushed = (item: ConnectedRepository) => (item.pushedAt ? Date.parse(item.pushedAt) : 0);
        const chosen = [...candidates].sort((left, right) => pushed(right) - pushed(left)).slice(0, limit);
        await (dependencies.send ?? (events => inngest.send(events)))(chosen.map(item => ({
            name: "repository/history.import.requested", data: { installationId, repositoryId: item.repositoryId },
        })));
    } catch (error) {
        writeLog("warn", "repository.history_import.request_failed", {
            repositories: repositories.length,
            errorType: error instanceof Error ? error.name : "unknown",
        });
    }
}
