import type { ActivitySummary } from "./api";
import { addDays, defaultRepositoryId, localDate, mondayOf, type WeekChoice } from "./presentation";

export type Opening = { repositoryId: string; week: WeekChoice };

/** The two weeks compose can show, as one range for the activity summary. */
export function openingRange(today: string): { from: string; to: string } {
    return { from: addDays(mondayOf(today), -7), to: today };
}

/**
 * Where compose opens: a repository and week with work in them, when there is any.
 * The repository the user last chose always wins; the one on screen wins while it has work. After that it is the one with
 * the newest work. Without a summary, or without work anywhere, it is the plain default.
 */
export function openingFor(
    repositories: readonly { id: string }[],
    summary: Pick<ActivitySummary, "repositories"> | null,
    choice: { rememberedId: string | null; shownId?: string },
    today: string,
    timeZone: string,
): Opening {
    const last = new Map((summary?.repositories ?? []).flatMap(row => row.lastActivityAt ? [[row.id, Date.parse(row.lastActivityAt)] as const] : []));
    const known = (id: string | null | undefined) => repositories.some(item => item.id === id) ? id! : null;
    const shown = known(choice.shownId);
    const busiest = repositories.reduce<string | null>((best, { id }) => last.has(id) && (best === null || last.get(id)! > last.get(best)!) ? id : best, null);
    const repositoryId = known(choice.rememberedId) ?? (shown && last.has(shown) ? shown : null) ?? busiest ?? shown ?? defaultRepositoryId(repositories, null);
    const at = last.get(repositoryId);
    const week = at !== undefined && localDate(new Date(at), timeZone) < mondayOf(today) ? "LAST_WEEK" : "THIS_WEEK";
    return { repositoryId, week };
}
