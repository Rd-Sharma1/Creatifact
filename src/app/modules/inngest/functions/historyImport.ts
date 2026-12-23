import { writeLog } from "../../../common/logger.js";
import { parseOrThrow } from "../../../common/validation.js";
import { historyImportService } from "../../repository/history/HistoryImportService.js";
import { inngest } from "../client.js";
import { historyImportRequestedEventSchema } from "../eventSchemas.js";

/** Stores a newly connected repository's recent work, one ChangeSet per day. Starts no drafting. */
export const historyImport = inngest.createFunction(
    {
        id: "import-repository-history",
        name: "Import a repository's recent work",
        triggers: [{ event: "repository/history.import.requested" }],
        retries: 3,
        // Two imports of one repository at once would both see the same work as missing.
        concurrency: { limit: 1, key: "event.data.repositoryId" },
        onFailure: ({ event, error }) => {
            writeLog("warn", "repository.history_import.failed", { workflowRunId: event.data.run_id, errorType: error.name });
        },
    },
    async ({ event, step, runId }) => {
        const target = parseOrThrow(historyImportRequestedEventSchema, event.data);
        // The event is sent when the repository is connected; later pushes arrive by webhook.
        const connectedAt = new Date(event.ts ?? Date.now());
        const days = await step.run("plan-days", () => historyImportService.plan(target, connectedAt));
        for (const day of days) {
            // Fetched and stored in one step, so patches never pass through Inngest.
            await step.run(`import-${day.head}`, () => historyImportService.importDay(target, day));
        }
        writeLog("info", "repository.history_import.completed", { workflowRunId: runId, repositoryId: target.repositoryId, days: days.length });
        return { days: days.length };
    },
);
