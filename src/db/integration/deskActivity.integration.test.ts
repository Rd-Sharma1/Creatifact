import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { zonedDayBounds } from "../../app/common/timeZone.js";
import { listArtifactRequestHistory, decodeHistoryCursor } from "../../app/modules/artifact-request/ArtifactRequestHistoryService.js";
import { getArtifactRequestDetails } from "../../app/modules/artifact-request/ArtifactCandidateService.js";
import { HistoryImportService } from "../../app/modules/repository/history/HistoryImportService.js";
import { UsageLimitReachedError, UserUsageLimits } from "../../app/modules/usage/UserUsageLimits.js";
import { allChangeSetsBelongTo, createArtifactRequest } from "../../app/modules/artifact-request/service.js";
import { RepositoryActivityReader } from "../../app/modules/repository/activity/RepositoryActivityReader.js";
import { buildRepositoryActivity } from "../../app/modules/repository/activity/RepositoryActivityService.js";
import type { ChangeSetChange, ChangeSetCommit } from "../../domain/types.js";
import { aiRunTable, artifactRequestTable } from "../schema.js";
import { createTestDatabase } from "../testDatabase.js";
import { IntegrationFixture } from "./fixtures.js";

const testDatabase = createTestDatabase();
const database = testDatabase.db;

function commit(message: string, timestamp: string): ChangeSetCommit {
    return { sha: randomUUID().replaceAll("-", ""), message, author: { name: null, username: null }, timestamp, url: "https://example.invalid" };
}

function change(filename: string, additions: number, deletions: number): ChangeSetChange {
    return { filename, previousFilename: null, status: "modified", additions, deletions, changes: additions + deletions, patch: "@@ synthetic @@" };
}

describe("Desk activity endpoints (PostgreSQL)", () => {
    before(async () => {
        await database.execute(sql`select 1`);
    });

    after(async () => {
        await testDatabase.close();
    });

    it("reads a repository's ChangeSets inside zoned day bounds and groups them by the user's day", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const repositoryId = await fixture.createRepository();
        const lateUtc = await fixture.createChangeSet(repositoryId, `${randomUUID()}...a`, {
            occurredAt: new Date("2026-03-02T20:00:00Z"),
            commits: [commit("Older work", "2026-03-02T19:00:00Z"), commit("Renew sessions\n\nbody", "2026-03-02T19:30:00Z")],
            changes: [change("src/session.ts", 3, 1), change("package-lock.json", 10, 0)],
        });
        const midday = await fixture.createChangeSet(repositoryId, `${randomUUID()}...b`, {
            occurredAt: new Date("2026-03-03T10:00:00Z"),
            commits: [commit("Bump lockfile", "2026-03-03T09:59:00Z")],
            changes: [change("package-lock.json", 4, 4)],
        });
        await fixture.createChangeSet(repositoryId, `${randomUUID()}...c`, { occurredAt: new Date("2026-03-10T10:00:00Z") });

        const reader = new RepositoryActivityReader(database);
        const range = { from: "2026-03-02", to: "2026-03-03", timeZone: "Asia/Kolkata" };
        const rows = await reader.changeSets(repositoryId, zonedDayBounds(range.from, range.to, range.timeZone));

        assert.deepEqual(rows.map(row => row.id), [midday, lateUtc]);
        const late = rows[1]!;
        assert.deepEqual(late.occurredAt, new Date("2026-03-02T20:00:00Z"));
        assert.deepEqual(late.filenames, ["src/session.ts", "package-lock.json"]);
        assert.equal(late.additions, 13);
        assert.equal(late.deletions, 1);
        assert.deepEqual(late.commits.map(item => item.message), ["Older work", "Renew sessions\n\nbody"]);

        const found = await reader.repository(repositoryId);
        assert.ok(found);
        const activity = buildRepositoryActivity(found, range, rows);
        // 20:00 UTC on the 2nd is 01:30 on the 3rd in Kolkata.
        assert.deepEqual(activity.days.map(day => [day.date, day.moments.map(moment => moment.changeSetId)]), [
            ["2026-03-02", []],
            ["2026-03-03", [lateUtc, midday]],
        ]);
        assert.equal(activity.days[1]!.moments[0]!.headline, "Renew sessions");
        assert.equal(activity.days[1]!.moments[0]!.routine, false);
        assert.equal(activity.days[1]!.moments[1]!.routine, true);
        assert.deepEqual(activity.totals, { moments: 2, commits: 3, additions: 17, deletions: 5 });
    });

    it("summarizes only the user's authorized repositories, with zero rows for quiet ones", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const userId = await fixture.createUser();
        const active = await fixture.createRepository();
        const quiet = await fixture.createRepository();
        const hidden = await fixture.createRepository();
        await fixture.grantRepository(userId, active);
        await fixture.grantRepository(userId, quiet);
        await fixture.createChangeSet(active, `${randomUUID()}...a`, {
            occurredAt: new Date("2026-03-02T08:00:00Z"),
            commits: [commit("One", "2026-03-02T08:00:00Z"), commit("Two", "2026-03-02T08:00:00Z")],
        });
        await fixture.createChangeSet(active, `${randomUUID()}...b`, {
            occurredAt: new Date("2026-03-03T08:00:00Z"),
            commits: [commit("Three", "2026-03-03T08:00:00Z")],
        });
        await fixture.createChangeSet(active, `${randomUUID()}...c`, { occurredAt: new Date("2026-04-01T08:00:00Z") });
        await fixture.createChangeSet(hidden, `${randomUUID()}...d`, { occurredAt: new Date("2026-03-02T08:00:00Z") });

        const summary = await new RepositoryActivityReader(database).summary(userId, zonedDayBounds("2026-03-01", "2026-03-31", "UTC"));

        assert.deepEqual(summary.map(item => item.id).sort(), [active, quiet].sort());
        const activeRow = summary.find(item => item.id === active);
        assert.equal(activeRow?.moments, 2);
        assert.equal(activeRow?.commits, 3);
        assert.deepEqual(activeRow?.lastActivityAt, new Date("2026-03-03T08:00:00Z"));
        const quietRow = summary.find(item => item.id === quiet);
        assert.deepEqual({ moments: quietRow?.moments, commits: quietRow?.commits, lastActivityAt: quietRow?.lastActivityAt }, {
            moments: 0,
            commits: 0,
            lastActivityAt: null,
        });
    });

    it("pages the user's requests newest first with stable ties, and hides other repositories", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const userId = await fixture.createUser();
        const visible = await fixture.createRepository();
        const other = await fixture.createRepository();
        await fixture.grantRepository(userId, visible);

        const tie = new Date("2026-04-01T12:00:00Z");
        const tiedA = await fixture.createRequest(visible, "COMPLETED", { createdAt: tie });
        const tiedB = await fixture.createRequest(visible, "COMPLETED", { createdAt: tie });
        const micro = await fixture.createRequest(visible, "COMPLETED", { createdAt: tie });
        // Microseconds that a JavaScript Date cannot hold; the cursor must still page past them correctly.
        await database.update(artifactRequestTable)
            .set({ createdAt: sql`'2026-04-01 12:00:00.000123'::timestamp` })
            .where(eq(artifactRequestTable.id, micro));
        const newest = await fixture.createRequest(visible, "FAILED", { createdAt: new Date("2026-04-02T12:00:00Z") });
        await fixture.createRequest(other, "COMPLETED", { createdAt: new Date("2026-04-03T12:00:00Z") });

        const seen: string[] = [];
        let cursor: string | null = null;
        do {
            const page: Awaited<ReturnType<typeof listArtifactRequestHistory>> = await listArtifactRequestHistory(
                userId,
                { limit: 1, cursor: cursor ? decodeHistoryCursor(cursor) : null },
                database,
            );
            assert.ok(page.items.length <= 1);
            seen.push(...page.items.map(item => item.id));
            cursor = page.nextCursor;
        } while (cursor && seen.length < 10);

        assert.deepEqual(seen, [newest, micro, ...[tiedA, tiedB].sort().reverse()]);
    });

    it("reports requested types, approved types and the newest TARGET headline", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const userId = await fixture.createUser();
        const repositoryId = await fixture.createRepository();
        await fixture.grantRepository(userId, repositoryId);
        const requestId = await fixture.createRequest(repositoryId, "COMPLETED", { artifactTypes: ["LINKEDIN_POST", "X_POST"] });
        const bare = await fixture.createRequest(repositoryId, "PENDING", { createdAt: new Date("2000-01-01T00:00:00Z") });
        const olderTarget = await fixture.createChangeSet(repositoryId, `${randomUUID()}...a`, {
            occurredAt: new Date("2026-03-01T08:00:00Z"),
            commits: [commit("Older target", "2026-03-01T08:00:00Z")],
        });
        const newerTarget = await fixture.createChangeSet(repositoryId, `${randomUUID()}...b`, {
            occurredAt: new Date("2026-03-02T08:00:00Z"),
            commits: [commit("Replace fixed-window limiter", "2026-03-02T08:00:00Z")],
        });
        const supporting = await fixture.createChangeSet(repositoryId, `${randomUUID()}...c`, {
            occurredAt: new Date("2026-03-05T08:00:00Z"),
            commits: [commit("Supporting only", "2026-03-05T08:00:00Z")],
        });
        await fixture.linkChangeSet(requestId, olderTarget);
        await fixture.linkChangeSet(requestId, newerTarget);
        await fixture.linkChangeSet(requestId, supporting, "SUPPORTING");
        await fixture.createArtifact(requestId, "X_POST");

        const { items, nextCursor } = await listArtifactRequestHistory(userId, { limit: 20, cursor: null }, database);

        assert.equal(nextCursor, null);
        assert.deepEqual(items.map(item => item.id), [requestId, bare]);
        const [first, second] = items;
        assert.deepEqual(first?.repository.id, repositoryId);
        assert.deepEqual(first?.artifactTypes, ["X_POST", "LINKEDIN_POST"]);
        assert.deepEqual(first?.approvedTypes, ["X_POST"]);
        assert.equal(first?.headline, "Replace fixed-window limiter");
        assert.equal(first?.status, "COMPLETED");
        assert.deepEqual(first?.scope, { type: "LATEST" });
        assert.deepEqual({ approved: second?.approvedTypes, headline: second?.headline }, { approved: [], headline: null });
    });

    it("reports willRetry only while a failed request is still waiting for another try", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const userId = await fixture.createUser();
        const repositoryId = await fixture.createRepository();
        await fixture.grantRepository(userId, repositoryId);
        const waiting = await fixture.createRequest(repositoryId, "FAILED");
        const exhausted = await fixture.createRequest(repositoryId, "FAILED");
        await database.update(artifactRequestTable).set({ updatedAt: new Date() }).where(eq(artifactRequestTable.id, waiting));
        await database.update(artifactRequestTable).set({ updatedAt: new Date(), generationRetryExhaustedAt: new Date() })
            .where(eq(artifactRequestTable.id, exhausted));

        const { items } = await listArtifactRequestHistory(userId, { limit: 20, cursor: null }, database);
        for (const [id, expected] of [[waiting, true], [exhausted, false]] as const) {
            assert.equal(items.find(item => item.id === id)?.willRetry, expected);
            assert.equal((await getArtifactRequestDetails(id, database))?.willRetry, expected);
        }
    });

    it("reports an expired request as failed, with the reason, before its row is updated", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const userId = await fixture.createUser();
        const repositoryId = await fixture.createRepository();
        await fixture.grantRepository(userId, repositoryId);
        const requestId = await fixture.createRequest(repositoryId, "GENERATING", { createdAt: new Date(Date.now() - 11 * 60_000) });
        await database.insert(aiRunTable).values({
            artifactRequestId: requestId, operation: "generation", promptVersion: "test", startedAt: new Date(), durationMs: 1,
            outcome: "FAILED", failureCategory: "UPSTREAM", workflowRunId: "run", retryAttempt: 0,
        });

        const details = await getArtifactRequestDetails(requestId, database);
        assert.deepEqual([details?.status, details?.willRetry, details?.failureReason], ["FAILED", false, "AI_UNAVAILABLE"]);
        const { items } = await listArtifactRequestHistory(userId, { limit: 20, cursor: null }, database);
        assert.deepEqual([items[0]?.status, items[0]?.willRetry], ["FAILED", false]);
        await database.delete(aiRunTable).where(eq(aiRunTable.artifactRequestId, requestId));
    });

    it("lets only one of two simultaneous requests through when the user has one draft left today", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const userId = await fixture.createUser();
        const repositoryId = await fixture.createRepository();
        await fixture.grantRepository(userId, repositoryId);
        const changeSetId = await fixture.createChangeSet(repositoryId, `${randomUUID()}...a`);
        // Two counted drafts today, plus ones that don't count: failed for good, expired, and no user.
        await fixture.createRequest(repositoryId, "COMPLETED", { userId });
        await fixture.createRequest(repositoryId, "COMPLETED", { userId });
        await fixture.createRequest(repositoryId, "FAILED", { userId, exhausted: true });
        await fixture.createRequest(repositoryId, "GENERATING", { userId, createdAt: new Date(Date.now() - 11 * 60_000) });
        await fixture.createRequest(repositoryId, "COMPLETED");

        const sent: string[] = [];
        const create = () => createArtifactRequest(
            { repositoryId, artifactTypes: ["X_POST"], scope: { type: "CHANGE_SETS", changeSetIds: [changeSetId] } },
            {
                userId,
                database,
                budget: { assertAvailable: async () => {} },
                // Room for both at once, so only the daily limit can stop the second.
                userLimits: new UserUsageLimits({ perDay: 3, perMonth: 10, concurrent: 5 }, database),
                activityMap: { recent: async () => [] },
                intentResolver: { interpret: async () => ({ scope: { type: "CHANGE_SETS", changeSetIds: [changeSetId] }, focusTerms: [], clarification: null }) },
                historyRetriever: { resolve: async () => [{ role: "TARGET", changeSet: { id: changeSetId } as never }] },
                send: async event => { sent.push(event.data.artifactRequestId); },
            },
        );

        const results = await Promise.allSettled([create(), create()]);
        const created = results.flatMap(result => result.status === "fulfilled" && result.value.kind === "created" ? [result.value] : []);
        const refused = results.flatMap(result => result.status === "rejected" ? [result.reason] : []);
        assert.equal(created.length, 1);
        assert.equal(refused.length, 1);
        assert.ok(refused[0] instanceof UsageLimitReachedError);
        assert.equal(refused[0].details?.limit, "DAILY");
        for (const item of created) fixture.trackRequest(item.request.id);
        assert.deepEqual(sent, created.map(item => item.request.id));
        const [row] = await database.select().from(artifactRequestTable).where(eq(artifactRequestTable.id, created[0]!.request.id));
        assert.equal(row?.userId, userId);
    });

    it("imports a connected repository's recent days once, dated by when the work happened", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const userId = await fixture.createUser();
        const repositoryId = await fixture.createRepository();
        const installationId = await fixture.connectRepository(userId, repositoryId);
        // c3 was pushed after installing and is already stored.
        fixture.trackChangeSet(await fixture.createChangeSet(repositoryId, "c2...c3", { commits: [{ ...commit("Pushed", "2026-12-16T09:00:00Z"), sha: "c3" }] }));

        const compared: string[] = [];
        const service = new HistoryImportService(database, {
            listDefaultBranchCommits: async () => [
                { sha: "c3", parents: ["c2"], committedAt: "2026-12-16T09:00:00Z" },
                { sha: "c2", parents: ["c1"], committedAt: "2026-12-15T18:00:00Z" },
                { sha: "c1", parents: ["c0"], committedAt: "2026-12-15T09:00:00Z" },
            ],
            retrieveChangeset: async ({ base, head, basehead }) => {
                compared.push(basehead);
                return {
                    base, head, basehead, changes: [change("src/a.ts", 1, 0)], newestCommitAt: null,
                    commits: [{ ...commit("One", "2026-12-15T09:00:00Z"), sha: "c1" }, { ...commit("Two", "2026-12-15T18:00:00Z"), sha: "c2" }],
                };
            },
        }, 14);
        const target = { installationId, repositoryId };
        const connectedAt = new Date("2026-12-16T12:00:00Z");

        for (const day of await service.plan(target, connectedAt)) {
            const id = await service.importDay(target, day);
            assert.ok(id);
            fixture.trackChangeSet(id);
            assert.equal(await service.importDay(target, day), id, "a repeated step stores nothing new");
        }
        assert.deepEqual([...new Set(compared)], ["c0...c2"]);
        assert.deepEqual(await service.plan(target, connectedAt), [], "a second import finds nothing to do");

        const rows = await new RepositoryActivityReader(database).changeSets(repositoryId, zonedDayBounds("2026-12-15", "2026-12-15", "UTC"));
        assert.deepEqual(rows.map(row => row.occurredAt), [new Date("2026-12-15T18:00:00Z")]);

        // Another installation's id does not reach this repository.
        assert.deepEqual(await service.plan({ installationId: installationId + 1, repositoryId }, connectedAt), []);
    });

    it("accepts selected ChangeSets only when every id belongs to the repository", async t => {
        const fixture = new IntegrationFixture(database);
        t.after(() => fixture.cleanup());
        const repositoryId = await fixture.createRepository();
        const otherRepositoryId = await fixture.createRepository();
        const own = await fixture.createChangeSet(repositoryId, `${randomUUID()}...a`);
        const ownToo = await fixture.createChangeSet(repositoryId, `${randomUUID()}...b`);
        const foreign = await fixture.createChangeSet(otherRepositoryId, `${randomUUID()}...c`);

        assert.equal(await allChangeSetsBelongTo(repositoryId, [own, ownToo], database), true);
        assert.equal(await allChangeSetsBelongTo(repositoryId, [own, foreign], database), false);
        assert.equal(await allChangeSetsBelongTo(repositoryId, [own, randomUUID()], database), false);
        assert.equal(await allChangeSetsBelongTo(repositoryId, [], database), false);
    });
});
