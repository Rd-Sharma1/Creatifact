import { writeLog } from "../../../common/logger.js";
import { artifactGenerationRetryService } from "../../artifact-request/ArtifactGenerationRetryService.js";
import { inngest } from "../client.js";

/** Tidies rows that nothing touched after they expired. Reads already treat them as failed, and no drafting starts here. */
export const expireStaleRequests = inngest.createFunction(
    {
        id: "expire-stale-artifact-requests",
        name: "Mark expired artifact requests as failed",
        triggers: [{ cron: "0 3 * * *" }],
        concurrency: { limit: 1 },
    },
    async ({ step }) => {
        const expired = await step.run("mark-expired-requests-failed", () => artifactGenerationRetryService.expireStale());
        writeLog("info", "artifact_request.expired_cleanup", { count: expired });
        return { expired };
    },
);
