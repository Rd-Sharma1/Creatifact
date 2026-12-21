import { and, eq, inArray } from "drizzle-orm";
import { db } from "../../../db/index.js";
import {
    artifactRequestChangeSetTable,
    artifactRequestTable,
    artifactRequestTypeTable,
    changeSetTable,
    repository,
} from "../../../db/schema.js";
import type { ArtifactRequest, ArtifactRequestScope, ChangeSetRole } from "../../../domain/types.js";
import { UpstreamProviderError } from "../../common/errors.js";
import { parseOrThrow } from "../../common/validation.js";
import { inngest } from "../inngest/client.js";
import { artifactGenerationRequestedEventSchema } from "../inngest/eventSchemas.js";
import { ArtifactGenerationRetryService, artifactGenerationRetryService } from "./ArtifactGenerationRetryService.js";
import { activityMapRepository, type ActivityMapReader } from "./activity/ActivityMapRepository.js";
import { globalAiBudget, type AiBudgetGuard } from "../usage/GlobalAiBudget.js";
import { userUsageLimits, type UserLimitGuard } from "../usage/UserUsageLimits.js";
import { artifactIntentResolver, type ArtifactIntentInterpreter } from "./intent/ArtifactIntentResolver.js";
import { workHistoryRetriever, type WorkHistoryRetrieverContract } from "./retrieval/WorkHistoryRetriever.js";
import type { ArtifactRequestCreateInput } from "./schema.js";

export type CreateArtifactRequestResult =
    | { kind: "repository-not-found" }
    | { kind: "change-sets-not-found" }
    | { kind: "empty-scope" }
    | { kind: "clarification-required"; clarification: string }
    | {
          kind: "created";
          request: ArtifactRequest;
          artifactTypes: ArtifactRequestCreateInput["artifactTypes"];
          scope: ArtifactRequestScope;
          targetChangeSetIds: string[];
          supportingChangeSetIds: string[];
      };

/** Selected moments must all belong to the repository; ids from elsewhere look the same as missing ones. */
export async function allChangeSetsBelongTo(repositoryId: string, changeSetIds: string[], database: typeof db = db): Promise<boolean> {
    const unique = [...new Set(changeSetIds)];
    if (unique.length === 0) return false;
    const owned = await database
        .select({ id: changeSetTable.id })
        .from(changeSetTable)
        .where(and(eq(changeSetTable.repositoryId, repositoryId), inArray(changeSetTable.id, unique)));
    return owned.length === unique.length;
}

/** If the event can't be sent, nothing will ever draft the request, so it must not stay pending. */
export async function sendOrFail(
    artifactRequestId: string,
    send: () => Promise<unknown>,
    requests: Pick<ArtifactGenerationRetryService, "failForGood"> = artifactGenerationRetryService,
): Promise<void> {
    try {
        await send();
    } catch (error) {
        await requests.failForGood(artifactRequestId);
        throw new UpstreamProviderError("Inngest", undefined, { cause: error });
    }
}

export async function createArtifactRequest(
    input: ArtifactRequestCreateInput,
    dependencies: {
        activityMap?: ActivityMapReader;
        intentResolver?: ArtifactIntentInterpreter;
        historyRetriever?: WorkHistoryRetrieverContract;
        correlationId?: string;
        /** The signed-in user the request is for. */
        userId: string;
        budget?: AiBudgetGuard;
        userLimits?: UserLimitGuard;
        database?: typeof db;
        send?: (event: { name: "artifact/generation.requested"; data: { artifactRequestId: string; correlationId?: string | undefined } }) => Promise<unknown>;
    },
): Promise<CreateArtifactRequestResult> {
    const database = dependencies.database ?? db;
    const userLimits = dependencies.userLimits ?? userUsageLimits;
    // Both before any LLM call: interpreting the request is already one.
    await (dependencies.budget ?? globalAiBudget).assertAvailable();
    await userLimits.precheck(dependencies.userId);

    const [existingRepository] = await database
        .select({ id: repository.id })
        .from(repository)
        .where(eq(repository.id, input.repositoryId));

    if (!existingRepository) return { kind: "repository-not-found" };

    if (input.scope?.type === "CHANGE_SETS" && !await allChangeSetsBelongTo(existingRepository.id, input.scope.changeSetIds, database)) {
        return { kind: "change-sets-not-found" };
    }

    const activity = await (dependencies.activityMap ?? activityMapRepository).recent(existingRepository.id);
    const intent = await (dependencies.intentResolver ?? artifactIntentResolver).interpret({
        instructions: input.instructions ?? "",
        explicitScope: input.scope,
        activity,
        ...(dependencies.correlationId ? { correlationId: dependencies.correlationId } : {}),
    });
    if (intent.clarification) {
        return { kind: "clarification-required", clarification: intent.clarification };
    }

    const resolvedChangeSets = await (dependencies.historyRetriever ?? workHistoryRetriever).resolve({
        repositoryId: existingRepository.id,
        scope: intent.scope,
        focusTerms: intent.focusTerms,
        ...(input.timeZone ? { timeZone: input.timeZone } : {}),
    });
    const targetChangeSets = resolvedChangeSets.filter(item => item.role === "TARGET");
    if (targetChangeSets.length === 0) return { kind: "empty-scope" };

    const createdRequest = await database.transaction(async tx => {
        await userLimits.lockAndCheck(dependencies.userId, tx);
        const [request] = await tx
            .insert(artifactRequestTable)
            .values({
                repositoryId: existingRepository.id,
                userId: dependencies.userId,
                instructions: input.instructions ?? null,
                scope: intent.scope,
                status: "PENDING",
            })
            .returning();

        if (!request) throw new Error("ArtifactRequest insert did not return a row");

        await tx.insert(artifactRequestTypeTable).values(
            input.artifactTypes.map(type => ({
                artifactRequestId: request.id,
                type,
            })),
        );

        await tx.insert(artifactRequestChangeSetTable).values(
            resolvedChangeSets.map(({ changeSet, role }) => ({
                artifactRequestId: request.id,
                changeSetId: changeSet.id,
                role: role satisfies ChangeSetRole,
            })),
        );

        return request;
    });

    await sendOrFail(createdRequest.id, () => (dependencies.send ?? (event => inngest.send(event)))({
        name: "artifact/generation.requested",
        data: parseOrThrow(artifactGenerationRequestedEventSchema, {
            artifactRequestId: createdRequest.id,
            ...(dependencies.correlationId ? { correlationId: dependencies.correlationId } : {}),
        }),
    }), new ArtifactGenerationRetryService(database));

    return {
        kind: "created",
        request: createdRequest,
        artifactTypes: input.artifactTypes,
        scope: intent.scope,
        targetChangeSetIds: targetChangeSets.map(item => item.changeSet.id),
        supportingChangeSetIds: resolvedChangeSets
            .filter(item => item.role === "SUPPORTING")
            .map(item => item.changeSet.id),
    };
}
