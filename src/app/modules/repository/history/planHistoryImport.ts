import type { ListedCommit } from "../../github/GithubRetrievalService.js";

/** One day's work on the default branch, as a GitHub compare. */
export type DayOfWork = { base: string; head: string; occurredAt: string };

const DAY_MS = 24 * 60 * 60_000;
const utcDay = (time: number) => Math.floor(time / DAY_MS);

/** The import window: whole UTC days back from `until`, the moment the repository was connected. */
export function importWindow(until: Date, days: number): { since: Date; until: Date } {
    return { since: new Date((utcDay(until.getTime()) - days) * DAY_MS), until };
}

/**
 * Splits the default branch into one compare per UTC day, newest first.
 *
 * Follows first parents, so a merged branch lands on the day it was merged and each compare starts where the previous
 * day ended. Commits already stored (a push that arrived by webhook, or an earlier import) end a stretch, so no work
 * is stored twice; that can split a day into two entries. A repository's very first commit is left out, because
 * GitHub has nothing to compare it with.
 */
export function planHistoryImport(
    commits: ListedCommit[],
    storedShas: ReadonlySet<string>,
    window: { since: Date; until: Date },
): DayOfWork[] {
    const bySha = new Map(commits.map(commit => [commit.sha, commit]));
    const days: DayOfWork[] = [];
    let open: { day: number; work: DayOfWork } | undefined;

    for (let commit = commits[0]; commit; commit = bySha.get(commit.parents[0] ?? "")) {
        const time = Date.parse(commit.committedAt);
        const parent = commit.parents[0];
        if (time < window.since.getTime()) break;
        if (!parent || storedShas.has(commit.sha) || time > window.until.getTime()) {
            open = undefined;
        } else if (open?.day === utcDay(time)) {
            open.work.base = parent;
        } else {
            open = { day: utcDay(time), work: { base: parent, head: commit.sha, occurredAt: commit.committedAt } };
            days.push(open.work);
        }
    }
    return days;
}
