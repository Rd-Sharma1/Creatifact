import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    activityRangeQuerySchema,
    buildRepositoryActivity,
    isRoutine,
    MAX_ACTIVITY_MOMENTS,
    momentHeadline,
    type ActivityChangeSetRow,
    type ActivityCommit,
} from "./RepositoryActivityService.js";

const repository = { id: "repo-1", owner: "relay-labs", name: "relay-api" };

function commit(message: string, timestamp: string | null, sha = "a81f2c7d9e0b"): ActivityCommit {
    return { sha, message, timestamp };
}

function row(id: string, occurredAt: string, overrides: Partial<ActivityChangeSetRow> = {}): ActivityChangeSetRow {
    return {
        id,
        occurredAt: new Date(occurredAt),
        filenames: ["src/app.ts"],
        additions: 10,
        deletions: 2,
        commits: [commit(`Work in ${id}`, occurredAt)],
        ...overrides,
    };
}

describe("activityRangeQuerySchema", () => {
    it("defaults the zone to UTC and accepts a 31-day range", () => {
        assert.deepEqual(activityRangeQuerySchema.parse({ from: "2026-12-01", to: "2026-12-31" }), {
            from: "2026-12-01",
            to: "2026-12-31",
            timeZone: "UTC",
        });
    });

    it("rejects reversed ranges, ranges over 31 days, bad dates and unknown zones", () => {
        for (const query of [
            { from: "2026-12-09", to: "2026-12-08" },
            { from: "2026-12-01", to: "2027-01-01" },
            { from: "2026-12-1", to: "2026-12-08" },
            { from: "2026-12-01", to: "2026-12-08", timeZone: "Mars/Olympus" },
            { from: ["2026-12-01", "2026-12-02"], to: "2026-12-08" },
            {},
        ]) {
            assert.equal(activityRangeQuerySchema.safeParse(query).success, false, JSON.stringify(query));
        }
    });
});

describe("momentHeadline", () => {
    it("uses the first line of the most recent commit", () => {
        assert.equal(momentHeadline([
            commit("Older change", "2026-12-08T09:00:00Z"),
            commit("Renew sessions before cookie expiry\n\nLonger body", "2026-12-08T16:40:00Z"),
        ]), "Renew sessions before cookie expiry");
    });

    it("breaks timestamp ties and missing timestamps by commit order", () => {
        assert.equal(momentHeadline([commit("First", null), commit("Second", null)]), "Second");
    });

    it("skips empty messages and falls back when none has text", () => {
        assert.equal(momentHeadline([commit("Real message", "2026-12-08T09:00:00Z"), commit("  \n", "2026-12-08T10:00:00Z")]), "Real message");
        assert.equal(momentHeadline([commit("", null)]), "Untitled change");
        assert.equal(momentHeadline([]), "Untitled change");
    });

    it("trims long headlines to 120 characters", () => {
        const headline = momentHeadline([commit("x".repeat(200), null)]);
        assert.equal(headline.length, 120);
        assert.ok(headline.endsWith("…"));
    });
});

describe("isRoutine", () => {
    it("is true only when every changed file is a manifest or lockfile", () => {
        assert.equal(isRoutine(["package-lock.json"]), true);
        assert.equal(isRoutine(["frontend/package.json", "frontend/package-lock.json", "go.sum"]), true);
        assert.equal(isRoutine(["package-lock.json", "src/index.ts"]), false);
        assert.equal(isRoutine(["my-package.json"]), false);
        assert.equal(isRoutine([]), false);
    });
});

describe("buildRepositoryActivity", () => {
    it("groups by day in the requested zone across UTC midnight and keeps empty days", () => {
        const activity = buildRepositoryActivity(
            repository,
            { from: "2026-12-08", to: "2026-12-10", timeZone: "Asia/Kolkata" },
            [
                // 2026-12-08 20:00 UTC is 2026-12-09 01:30 in Kolkata.
                row("late-utc", "2026-12-08T20:00:00Z"),
                row("morning", "2026-12-08T04:00:00Z"),
                row("same-day-later", "2026-12-08T10:00:00Z"),
            ],
        );

        assert.deepEqual(activity.days.map(day => [day.date, day.moments.map(moment => moment.changeSetId)]), [
            ["2026-12-08", ["morning", "same-day-later"]],
            ["2026-12-09", ["late-utc"]],
            ["2026-12-10", []],
        ]);
        assert.deepEqual(activity.totals, { moments: 3, commits: 3, additions: 30, deletions: 6 });
        assert.equal(activity.truncated, false);
        assert.deepEqual(activity.repository, repository);
    });

    it("shapes a moment without patches, newest commits first, with short shas", () => {
        const commits = Array.from({ length: 12 }, (_, index) =>
            commit(`Commit ${index}\nbody`, `2026-12-08T${String(index + 8).padStart(2, "0")}:00:00Z`, `sha${index}abcdefgh`));
        const [day] = buildRepositoryActivity(repository, { from: "2026-12-08", to: "2026-12-08", timeZone: "UTC" }, [
            row("cs", "2026-12-08T20:00:00Z", { commits, filenames: ["package-lock.json"], additions: 5, deletions: 1 }),
        ]).days;
        const moment = day!.moments[0]!;

        assert.equal(moment.headline, "Commit 11");
        assert.equal(moment.commitCount, 12);
        assert.equal(moment.fileCount, 1);
        assert.equal(moment.commits.length, 10);
        assert.deepEqual(moment.commits[0], { sha: "sha11ab", message: "Commit 11" });
        assert.equal(moment.firstCommitAt, "2026-12-08T08:00:00.000Z");
        assert.equal(moment.lastCommitAt, "2026-12-08T19:00:00.000Z");
        assert.equal(moment.routine, true);
        assert.equal("patch" in moment, false);
    });

    it("falls back to the ChangeSet time when commits have no timestamps", () => {
        const [day] = buildRepositoryActivity(repository, { from: "2026-12-08", to: "2026-12-08", timeZone: "UTC" }, [
            row("cs", "2026-12-08T12:00:00Z", { commits: [commit("No time", null)] }),
        ]).days;
        assert.equal(day!.moments[0]!.firstCommitAt, "2026-12-08T12:00:00.000Z");
        assert.equal(day!.moments[0]!.lastCommitAt, "2026-12-08T12:00:00.000Z");
    });

    it("keeps the newest 200 and marks the result truncated", () => {
        const rows = Array.from({ length: MAX_ACTIVITY_MOMENTS + 1 }, (_, index) =>
            row(`cs-${String(index).padStart(3, "0")}`, new Date(Date.UTC(2026, 11, 8, 0, index)).toISOString()));
        const activity = buildRepositoryActivity(repository, { from: "2026-12-08", to: "2026-12-08", timeZone: "UTC" }, rows);

        assert.equal(activity.truncated, true);
        assert.equal(activity.totals.moments, MAX_ACTIVITY_MOMENTS);
        assert.equal(activity.days[0]!.moments.some(moment => moment.changeSetId === "cs-000"), false);
        assert.equal(activity.days[0]!.moments.at(-1)!.changeSetId, "cs-200");
    });
});
