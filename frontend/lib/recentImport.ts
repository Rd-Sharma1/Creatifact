// When someone connects their first repositories, the server reads their recent work in the background. The API doesn't
// say whether that is still going, so the page goes by what it saw itself: this tab clicked Install while the user had
// no repositories, and came back with some. For a short while after that, an empty week may only be unread.
// "No activity anywhere" is no signal: a long-connected user with a quiet month looks the same.

const KEY = "creatifact:installing";
/** GitHub's round trip has to finish within the server's 10-minute sign-in state; the rest is slack for the way back. */
const RETURN_WITHIN_MS = 15 * 60_000;
/** How long the page says it is reading, and keeps looking. After this it stops guessing. */
export const IMPORT_WINDOW_MS = 2 * 60_000;
export const IMPORT_POLL_MS = 5_000;
/** How long after connecting an empty week isn't called "nothing pushed": a slow or failed import looks the same. */
const JUST_CONNECTED_MS = 15 * 60_000;
export const IMPORTING_LINE = "Reading your recent work. This can take a minute.";
/** An empty week, once the page has stopped looking, for someone who has just connected (wording approved 2026-12-23). */
export const notYetLine = (week: "this week" | "last week") => `No work from ${week} yet. If you just connected this repository, check back in a few minutes.`;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Install = { userId: string; startedAt: number; returnedAt?: number };

/** Call when the user, who has no repositories yet, leaves to install the GitHub App. */
export function rememberInstall(store: Store, userId: string, now: number): void {
    store.setItem(KEY, JSON.stringify({ userId, startedAt: now } satisfies Install));
}

/** For a user who has just connected: when the page stops looking for their work, which may be in the past. Null for
    anyone else. The window starts at the first load with repositories, and a reload doesn't extend it. */
export function importWindowEnd(store: Store, userId: string, hasRepositories: boolean, now: number): number | null {
    const install = read(store);
    if (!install) return null;
    if (install.userId !== userId) { store.removeItem(KEY); return null; }
    const returnedAt = install.returnedAt ?? now;
    if (install.returnedAt === undefined && now - install.startedAt > RETURN_WITHIN_MS) { store.removeItem(KEY); return null; }
    // Came back without installing, or not back yet.
    if (!hasRepositories) return null;
    if (now - returnedAt >= JUST_CONNECTED_MS) { store.removeItem(KEY); return null; }
    if (install.returnedAt === undefined) store.setItem(KEY, JSON.stringify({ ...install, returnedAt } satisfies Install));
    return returnedAt + IMPORT_WINDOW_MS;
}

function read(store: Store): Install | null {
    try {
        const value = JSON.parse(store.getItem(KEY) ?? "null") as Partial<Install> | null;
        return value && typeof value.userId === "string" && typeof value.startedAt === "number" ? value as Install : null;
    } catch {
        return null;
    }
}
