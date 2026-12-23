import { z } from "zod";
import { addDays, daysBetween, timeZoneSchema, zonedDate } from "../../../common/timeZone.js";

export const MAX_ACTIVITY_RANGE_DAYS = 31;
/** The same cap as the scope resolver's MAX_SCOPE_MATCHES. */
export const MAX_ACTIVITY_MOMENTS = 200;
const MAX_HEADLINE_LENGTH = 120;
const MAX_MOMENT_COMMITS = 10;
const UNTITLED_HEADLINE = "Untitled change";

/** Dependency manifests and lockfiles; a moment that only touches these is housekeeping (D3). */
export const ROUTINE_FILENAMES: ReadonlySet<string> = new Set([
    "package.json",
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "go.sum",
    "Cargo.lock",
    "poetry.lock",
    "Gemfile.lock",
]);

export const activityRangeQuerySchema = z
    .object({
        from: z.iso.date(),
        to: z.iso.date(),
        timeZone: timeZoneSchema.default("UTC"),
    })
    .refine(query => query.from <= query.to, { path: ["to"], message: "to must be on or after from" })
    .refine(query => daysBetween(query.from, query.to) + 1 <= MAX_ACTIVITY_RANGE_DAYS, {
        path: ["to"],
        message: `range must be ${MAX_ACTIVITY_RANGE_DAYS} days or fewer`,
    });

export const repositoryParamsSchema = z.object({ repositoryId: z.uuid() });

export type ActivityRange = z.infer<typeof activityRangeQuerySchema>;

export type ActivityCommit = { sha: string; message: string; timestamp: string | null };

/** One ChangeSet as read for the activity views: names, counts and commit messages only, never patches. */
export type ActivityChangeSetRow = {
    id: string;
    occurredAt: Date;
    filenames: string[];
    additions: number;
    deletions: number;
    commits: ActivityCommit[];
};

export type ActivityMoment = {
    changeSetId: string;
    headline: string;
    commitCount: number;
    fileCount: number;
    additions: number;
    deletions: number;
    firstCommitAt: string;
    lastCommitAt: string;
    commits: Array<{ sha: string; message: string }>;
    routine: boolean;
};

export type RepositoryActivity = {
    repository: { id: string; owner: string; name: string };
    range: ActivityRange;
    totals: { moments: number; commits: number; additions: number; deletions: number };
    truncated: boolean;
    days: Array<{ date: string; moments: ActivityMoment[] }>;
};

function commitTime(commit: ActivityCommit): number {
    const time = commit.timestamp ? Date.parse(commit.timestamp) : Number.NaN;
    return Number.isFinite(time) ? time : 0;
}

function trimLine(value: string): string {
    const line = value.split(/\r?\n/, 1)[0]!.trim();
    return line.length > MAX_HEADLINE_LENGTH ? `${line.slice(0, MAX_HEADLINE_LENGTH - 1)}…` : line;
}

/** Newest first; GitHub lists commits oldest first, so later position breaks timestamp ties. */
function newestFirst(commits: ActivityCommit[]): ActivityCommit[] {
    return commits
        .map((commit, index) => ({ commit, index }))
        .sort((left, right) => commitTime(right.commit) - commitTime(left.commit) || right.index - left.index)
        .map(item => item.commit);
}

/** The first line of the most recent commit message with any text, trimmed to 120 characters. */
export function momentHeadline(commits: ActivityCommit[]): string {
    for (const commit of newestFirst(commits)) {
        const line = trimLine(commit.message ?? "");
        if (line) return line;
    }
    return UNTITLED_HEADLINE;
}

export function isRoutine(filenames: string[]): boolean {
    return filenames.length > 0 && filenames.every(filename => ROUTINE_FILENAMES.has(filename.split("/").pop() ?? filename));
}

function toMoment(row: ActivityChangeSetRow): ActivityMoment {
    const ordered = newestFirst(row.commits);
    const times = row.commits.map(commitTime).filter(time => time > 0);
    const fallback = row.occurredAt.toISOString();
    return {
        changeSetId: row.id,
        headline: momentHeadline(row.commits),
        commitCount: row.commits.length,
        fileCount: row.filenames.length,
        additions: row.additions,
        deletions: row.deletions,
        firstCommitAt: times.length ? new Date(Math.min(...times)).toISOString() : fallback,
        lastCommitAt: times.length ? new Date(Math.max(...times)).toISOString() : fallback,
        commits: ordered.slice(0, MAX_MOMENT_COMMITS).map(commit => ({ sha: commit.sha.slice(0, 7), message: trimLine(commit.message ?? "") })),
        routine: isRoutine(row.filenames),
    };
}

/**
 * Groups ChangeSets by calendar day in the requested zone. Every day in the range is present, oldest first,
 * and moments within a day run oldest first. `rows` may hold one more than the cap to signal truncation;
 * the oldest beyond the cap are left out.
 */
export function buildRepositoryActivity(
    repository: RepositoryActivity["repository"],
    range: ActivityRange,
    rows: ActivityChangeSetRow[],
): RepositoryActivity {
    const newest = [...rows]
        .sort((left, right) => right.occurredAt.getTime() - left.occurredAt.getTime() || right.id.localeCompare(left.id));
    const kept = newest.slice(0, MAX_ACTIVITY_MOMENTS);

    const days = new Map<string, ActivityMoment[]>();
    for (let date = range.from; date <= range.to; date = addDays(date, 1)) days.set(date, []);
    for (const row of [...kept].reverse()) days.get(zonedDate(row.occurredAt, range.timeZone))?.push(toMoment(row));

    const moments = [...days.values()].flat();
    return {
        repository,
        range,
        totals: {
            moments: moments.length,
            commits: moments.reduce((total, moment) => total + moment.commitCount, 0),
            additions: moments.reduce((total, moment) => total + moment.additions, 0),
            deletions: moments.reduce((total, moment) => total + moment.deletions, 0),
        },
        truncated: newest.length > MAX_ACTIVITY_MOMENTS,
        days: [...days.entries()].map(([date, dayMoments]) => ({ date, moments: dayMoments })),
    };
}
