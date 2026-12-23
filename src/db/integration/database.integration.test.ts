import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { authenticateSession, createSession } from "../../app/modules/auth/githubAuth.js";
import { userHasRepositoryAccess } from "../../app/modules/auth/repositoryAuthorization.js";
import { persistChangeSet } from "../../app/modules/changeset/persist.js";
import { selectArtifactCandidate } from "../../app/modules/artifact-request/ArtifactCandidateService.js";
import { ArtifactGenerationRetryService } from "../../app/modules/artifact-request/ArtifactGenerationRetryService.js";
import { handleArtifactGenerationFailure } from "../../app/modules/inngest/functions/artifactGeneration.js";
import { AiUsageRepository } from "../../app/modules/usage/AiUsageRepository.js";
import { aiRunTable, artifactRequestTable, artifactTable, authSessionTable } from "../schema.js";
import { createTestDatabase } from "../testDatabase.js";
import { IntegrationFixture } from "./fixtures.js";

const testDatabase = createTestDatabase();
const database = testDatabase.db;

describe("isolated PostgreSQL integration", () => {
    before(async () => {
        await database.execute(sql`select 1`);
    });

    after(async () => {
        await testDatabase.close();
    });

    it("persists sessions and rejects them after database expiry", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const userId = await fixture.createUser();
        const token = await createSession(userId, database);

        assert.equal(await authenticateSession(token, database), userId);
        const [session] = await database.select({ id: authSessionTable.id }).from(authSessionTable)
            .where(eq(authSessionTable.userId, userId));
        assert.ok(session);
        await database.update(authSessionTable).set({ expiresAt: new Date(Date.now() - 1_000) })
            .where(eq(authSessionTable.id, session.id));
        assert.equal(await authenticateSession(token, database), undefined);
    });

    it("isolates repository access to the user with an explicit grant", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const ownerId = await fixture.createUser();
        const otherUserId = await fixture.createUser();
        const repositoryId = await fixture.createRepository();
        await fixture.grantRepository(ownerId, repositoryId);

        assert.equal(await userHasRepositoryAccess(ownerId, repositoryId, database), true);
        assert.equal(await userHasRepositoryAccess(otherUserId, repositoryId, database), false);
    });

    it("returns the same ChangeSet for duplicate repository/range persistence", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const repositoryId = await fixture.createRepository();
        const changeSet = {
            repositoryId,
            base: "synthetic-base",
            head: "synthetic-head",
            basehead: `synthetic-${randomUUID()}`,
            commits: [],
            changes: [],
            occurredAt: new Date("2026-12-01T10:00:00Z"),
        };

        const first = await persistChangeSet(changeSet, database);
        const second = await persistChangeSet(changeSet, database);

        assert.ok(first);
        fixture.trackChangeSet(first);
        assert.equal(second, first);
    });

    it("selects the same candidate idempotently and keeps one final Artifact", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const repositoryId = await fixture.createRepository();
        const requestId = await fixture.createRequest(repositoryId);
        const candidateId = await fixture.createCandidate(requestId);

        const first = await selectArtifactCandidate({ artifactRequestId: requestId, candidateId }, database);
        const second = await selectArtifactCandidate({ artifactRequestId: requestId, candidateId }, database);
        const artifacts = await database.select().from(artifactTable).where(eq(artifactTable.artifactRequestId, requestId));

        assert.equal(first.kind, "selected");
        assert.equal(second.kind, "selected");
        if (first.kind === "selected" && second.kind === "selected") assert.equal(second.artifact.id, first.artifact.id);
        assert.equal(artifacts.length, 1);
    });

    it("expires every open request past its time and leaves the rest alone", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const repositoryId = await fixture.createRepository();
        const old = { createdAt: new Date(Date.now() - 11 * 60_000) };
        const expired = [
            await fixture.createRequest(repositoryId, "PENDING", old),
            await fixture.createRequest(repositoryId, "GENERATING", old),
            await fixture.createRequest(repositoryId, "FAILED", old),
        ];
        const completed = await fixture.createRequest(repositoryId, "COMPLETED", old);
        const recent = await fixture.createRequest(repositoryId, "PENDING");

        const retries = new ArtifactGenerationRetryService(database);
        assert.ok(await retries.expireStale() >= 3);

        const rows = await database.select().from(artifactRequestTable).where(eq(artifactRequestTable.repositoryId, repositoryId));
        const find = (id: string) => rows.find(row => row.id === id);
        for (const id of expired) {
            assert.equal(find(id)?.status, "FAILED");
            assert.ok(find(id)?.generationRetryExhaustedAt);
        }
        assert.equal(find(completed)?.status, "COMPLETED");
        assert.equal(find(recent)?.status, "PENDING");
    });

    it("ends an expired request instead of requeueing it, and never reopens a completed one", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const repositoryId = await fixture.createRepository();
        const expired = await fixture.createRequest(repositoryId, "FAILED", { createdAt: new Date(Date.now() - 11 * 60_000) });
        const completed = await fixture.createRequest(repositoryId, "COMPLETED");
        const unsent = await fixture.createRequest(repositoryId, "PENDING");

        const retries = new ArtifactGenerationRetryService(database);
        assert.deepEqual(await retries.requeue([expired]), []);
        await retries.failForGood(completed);
        await retries.failForGood(unsent);

        const rows = await database.select().from(artifactRequestTable).where(eq(artifactRequestTable.repositoryId, repositoryId));
        const find = (id: string) => rows.find(row => row.id === id);
        assert.ok(find(expired)?.generationRetryExhaustedAt);
        assert.equal(find(completed)?.status, "COMPLETED");
        assert.equal(find(unsent)?.status, "FAILED");
        assert.ok(find(unsent)?.generationRetryExhaustedAt);
    });

    it("onFailure requeues a FAILED request, backs off, and re-fires generation with a retry event ID", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const repositoryId = await fixture.createRepository();
        const requestId = await fixture.createRequest(repositoryId, "FAILED");
        const step = new RecordingSteps();
        const markedFailed: string[] = [];

        const result = await handleArtifactGenerationFailure(requestId, false, step.tools(), {
            markFailed: async id => { markedFailed.push(id); },
            retry: new ArtifactGenerationRetryService(database),
            maxRequeues: 3,
        });

        assert.deepEqual(result, { outcome: "retried", attempt: 1 });
        assert.deepEqual(markedFailed, [requestId]);
        assert.deepEqual(step.sleeps, ["1m"]);
        assert.deepEqual(step.events.map(event => event.id), [`retry:${requestId}:1`]);
        assert.deepEqual(step.events[0]?.data, { artifactRequestId: requestId });
        const [persisted] = await database.select().from(artifactRequestTable).where(eq(artifactRequestTable.id, requestId));
        assert.equal(persisted?.status, "PENDING");
        assert.equal(persisted?.generationRetryAttempts, 1);
        assert.equal(persisted?.generationRetryExhaustedAt, null);
    });

    it("onFailure marks a FAILED request exhausted at the cap and emits nothing", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const repositoryId = await fixture.createRepository();
        const requestId = await fixture.createRequest(repositoryId, "FAILED");
        await database.update(artifactRequestTable).set({ generationRetryAttempts: 3 }).where(eq(artifactRequestTable.id, requestId));
        const step = new RecordingSteps();

        const result = await handleArtifactGenerationFailure(requestId, false, step.tools(), {
            markFailed: async () => {},
            retry: new ArtifactGenerationRetryService(database),
            maxRequeues: 3,
        });

        assert.deepEqual(result, { outcome: "exhausted" });
        assert.deepEqual(step.sleeps, []);
        assert.deepEqual(step.events, []);
        const [persisted] = await database.select().from(artifactRequestTable).where(eq(artifactRequestTable.id, requestId));
        assert.equal(persisted?.status, "FAILED");
        assert.equal(persisted?.generationRetryAttempts, 3);
        assert.ok(persisted?.generationRetryExhaustedAt);
    });

    it("sums today's AI usage from reported units, and from tokens where none were reported", async t => {
        // A day no other test writes to.
        const day = new Date("2001-02-03T00:00:00Z");
        const run = (startedAt: string, values: Partial<typeof aiRunTable.$inferInsert>) => ({
            operation: "generation", promptVersion: "test", durationMs: 1, outcome: "SUCCEEDED", startedAt: new Date(startedAt), ...values,
        });
        const inserted = await database.insert(aiRunTable).values([
            run("2001-02-03T00:00:00Z", { model: "known", usageUnits: 0.409, inputTokens: 1_000_000 }),
            run("2001-02-03T12:00:00Z", { model: "known", inputTokens: 1_000_000, outputTokens: 1_000_000 }),
            run("2001-02-03T23:59:59Z", { model: "unknown", outputTokens: 1_000_000 }),
            run("2001-02-03T23:59:59Z", { model: null, outcome: "REJECTED" }),
            run("2001-02-02T23:59:59Z", { model: "known", usageUnits: 500 }),
        ]).returning({ id: aiRunTable.id });
        t.after(() => database.delete(aiRunTable).where(inArray(aiRunTable.id, inserted.map(row => row.id))));
        // The query has no upper bound, so measure against what later rows already add.
        const costs = { known: { inputPerMillion: 10, outputPerMillion: 20 }, dear: { inputPerMillion: 30, outputPerMillion: 60 } };
        const usage = new AiUsageRepository(costs, database);
        const nextDay = await usage.unitsUsedToday(new Date(day.getTime() + 24 * 60 * 60_000));
        const total = await usage.unitsUsedToday(new Date("2001-02-03T18:00:00Z"));
        assert.ok(Math.abs(total - nextDay - 90.409) < 1e-6, String(total - nextDay));
    });

    it("onFailure marks a permanent failure exhausted without requeueing it", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const repositoryId = await fixture.createRepository();
        const requestId = await fixture.createRequest(repositoryId, "FAILED");
        const step = new RecordingSteps();

        const result = await handleArtifactGenerationFailure(requestId, true, step.tools(), {
            markFailed: async () => {},
            retry: new ArtifactGenerationRetryService(database),
            maxRequeues: 3,
        });

        assert.deepEqual(result, { outcome: "exhausted" });
        assert.deepEqual(step.events, []);
        const [persisted] = await database.select().from(artifactRequestTable).where(eq(artifactRequestTable.id, requestId));
        assert.equal(persisted?.status, "FAILED");
        assert.equal(persisted?.generationRetryAttempts, 0);
        assert.ok(persisted?.generationRetryExhaustedAt);
    });

    it("onFailure leaves a request that is not FAILED untouched", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const repositoryId = await fixture.createRepository();
        const requestId = await fixture.createRequest(repositoryId, "COMPLETED");
        const step = new RecordingSteps();

        const result = await handleArtifactGenerationFailure(requestId, false, step.tools(), {
            markFailed: async () => {},
            retry: new ArtifactGenerationRetryService(database),
            maxRequeues: 3,
        });

        assert.deepEqual(result, { outcome: "skipped" });
        assert.deepEqual(step.events, []);
        const [persisted] = await database.select().from(artifactRequestTable).where(eq(artifactRequestTable.id, requestId));
        assert.equal(persisted?.status, "COMPLETED");
        assert.equal(persisted?.generationRetryAttempts, 0);
        assert.equal(persisted?.generationRetryExhaustedAt, null);
    });
});

type FailureStepTools = Parameters<typeof handleArtifactGenerationFailure>[2];

// Runs step callbacks inline and records sleeps and sent events instead of calling Inngest.
class RecordingSteps {
    readonly sleeps: string[] = [];
    readonly events: { id?: string; name: string; data: unknown }[] = [];

    tools(): FailureStepTools {
        return {
            run: async (_id: string, fn: () => unknown) => fn(),
            sleep: async (_id: string, duration: string) => { this.sleeps.push(duration); },
            sendEvent: async (_id: string, payload: { id?: string; name: string; data: unknown }) => {
                this.events.push(payload);
                return { ids: [] };
            },
        } as unknown as FailureStepTools;
    }
}
