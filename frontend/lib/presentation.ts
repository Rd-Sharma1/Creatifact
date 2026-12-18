import type { ArtifactCandidate, ArtifactRequestHistoryItem, ArtifactRequestScope, ArtifactRequestStatus, ArtifactType } from "./api";

export const typeName: Record<ArtifactType, string> = { X_POST: "X post", LINKEDIN_POST: "LinkedIn post" };
export const typeLimit: Record<ArtifactType, number> = { X_POST: 280, LINKEDIN_POST: 3000 };

/** Character count as the editor and the server both see it (code points, not UTF-16 units). */
export function characterCount(text: string): number {
    return Array.from(text).length;
}

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
export function roman(n: number): string {
    return ROMAN[n - 1] ?? String(n);
}

export function greeting(hour: number): string {
    if (hour < 5) return "Working late";
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
}

/** Formats a `YYYY-MM-DD` date as "Dec 8" without shifting it through UTC. */
export function shortDate(isoDate: string): string {
    const [year, month, day] = isoDate.split("-").map(Number);
    return new Date(year!, month! - 1, day!).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** The scope as it reads inside a sentence: "Write an X post about this week". */
export function scopePhrase(scope: ArtifactRequestScope | null): string {
    if (!scope) return "your latest push";
    switch (scope.type) {
        case "LATEST": return "your latest push";
        case "TODAY": return "today";
        case "YESTERDAY": return "yesterday";
        case "THIS_WEEK": return "this week";
        case "LAST_WEEK": return "last week";
        case "DATE_RANGE": return scope.from === scope.to ? shortDate(scope.from) : `${shortDate(scope.from)} – ${shortDate(scope.to)}`;
        case "CHANGE_SETS": return momentCount(scope.changeSetIds.length);
    }
}

/** "1,284": counts people compare, so they always carry separators. */
export function formatCount(count: number): string {
    return count.toLocaleString("en-US");
}

/** A long quote's opening, ending in "…", or null when it is short enough to show whole. Counts characters, so emoji never split. */
export function quoteOpening(quote: string, limit = 120): string | null {
    const characters = Array.from(quote);
    return characters.length > limit * 1.25 ? `${characters.slice(0, limit).join("").trimEnd()}…` : null;
}

export function momentCount(count: number): string {
    return `${count} ${count === 1 ? "moment" : "moments"}`;
}

/** The scope as a heading: "This week", "Latest push", "Dec 8 – Dec 12", "4 moments". */
export function scopeTitle(scope: ArtifactRequestScope | null): string {
    if (!scope || scope.type === "LATEST") return "Latest push";
    const phrase = scopePhrase(scope);
    return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

export type RequestPhase = "QUEUED" | "DRAFTING" | "RETRYING" | "READY" | "SIGNED" | "FAILED";

/**
 * A failed request isn't finished: the server tries again after 1, 5 and 15 minutes, about 43 minutes in all
 * (GENERATION_RETRY_BACKOFF). The API doesn't say whether tries are left, so a recent failure counts as still being retried.
 */
const RETRY_WINDOW_MS = 45 * 60_000;
export function isRetrying(status: ArtifactRequestStatus, createdAt: string, now: Date): boolean {
    return status === "FAILED" && now.getTime() - new Date(createdAt).getTime() < RETRY_WINDOW_MS;
}

export function requestPhase(status: ArtifactRequestStatus, approvedTypes: number, requestedTypes: number, retrying = false): RequestPhase {
    if (status === "PENDING") return "QUEUED";
    if (status === "GENERATING") return "DRAFTING";
    if (status === "FAILED" && approvedTypes === 0) return retrying ? "RETRYING" : "FAILED";
    return approvedTypes > 0 && approvedTypes >= requestedTypes ? "SIGNED" : "READY";
}

export const phaseLabel: Record<RequestPhase, string> = {
    QUEUED: "Queued",
    DRAFTING: "Drafting",
    RETRYING: "Trying again",
    READY: "Ready to sign",
    SIGNED: "Signed off",
    FAILED: "Didn’t finish",
};

export type ArrangedProof = { candidate: ArtifactCandidate; number: number; hidden: boolean };
export type ProofArrangement = { proofs: ArrangedProof[]; setAside: number; others: number };

/**
 * Orders one format's candidates and decides which are tucked away. Tucked proofs stay in
 * the list (marked hidden) so the page can collapse them in place instead of removing them.
 */
export function arrangeProofs(
    candidates: ArtifactCandidate[],
    options: { approved: boolean; showSetAside: boolean; showOthers: boolean },
): ProofArrangement {
    const ordered = [...candidates].sort((left, right) => left.ordinal - right.ordinal);
    let setAside = 0;
    let others = 0;
    const proofs = ordered.map((candidate, index) => {
        let hidden = false;
        if (candidate.status === "DISCARDED") {
            setAside += 1;
            hidden = !options.showSetAside;
        } else if (options.approved && candidate.status !== "SELECTED") {
            others += 1;
            hidden = !options.showOthers;
        }
        return { candidate, number: index + 1, hidden };
    });
    return { proofs, setAside, others };
}

/** Repositories grouped by owner, keeping the order the API returned them in. */
export function groupByOwner<T extends { owner: string }>(repositories: readonly T[]): Array<{ owner: string; repositories: T[] }> {
    const groups = new Map<string, T[]>();
    for (const repository of repositories) {
        const group = groups.get(repository.owner);
        if (group) group.push(repository);
        else groups.set(repository.owner, [repository]);
    }
    return Array.from(groups, ([owner, items]) => ({ owner, repositories: items }));
}

/** The repository picked last time if it is still authorized, otherwise the first one. */
export function defaultRepositoryId(repositories: readonly { id: string }[], rememberedId: string | null): string {
    if (rememberedId && repositories.some(repository => repository.id === rememberedId)) return rememberedId;
    return repositories[0]?.id ?? "";
}

/* ---------- Weeks, in the user's time zone ---------- */

/** The browser's IANA zone, falling back to UTC. Sent with requests so "this week" is the user's week. */
export function browserTimeZone(): string {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch { return "UTC"; }
}

/** `YYYY-MM-DD` for an instant as the calendar reads in `timeZone`. */
export function localDate(at: Date, timeZone: string): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

export function addDays(isoDate: string, days: number): string {
    const d = new Date(`${isoDate}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

/** The Monday of the week holding `isoDate` (weeks start on Monday). */
export function mondayOf(isoDate: string): string {
    const weekday = (new Date(`${isoDate}T12:00:00Z`).getUTCDay() + 6) % 7;
    return addDays(isoDate, -weekday);
}

export type WeekChoice = "THIS_WEEK" | "LAST_WEEK";

/** The seven days of a week and the range to ask the API for (this week stops at today). */
export function week(choice: WeekChoice, today: string): { days: string[]; from: string; to: string } {
    const monday = choice === "THIS_WEEK" ? mondayOf(today) : addDays(mondayOf(today), -7);
    const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    return { days, from: monday, to: choice === "THIS_WEEK" ? today : days[6]! };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "Mon", "7 Dec" for a `YYYY-MM-DD` date, without shifting it through a time zone. */
export function dayLabel(isoDate: string): { weekday: string; short: string } {
    const [, month, day] = isoDate.split("-").map(Number);
    const weekday = (new Date(`${isoDate}T12:00:00Z`).getUTCDay() + 6) % 7;
    return { weekday: WEEKDAYS[weekday]!, short: `${day} ${MONTHS[month! - 1]}` };
}

/** "7 – 13 Dec", or "30 Nov – 6 Dec" across a month. */
export function weekSpan(from: string, to: string): string {
    const a = dayLabel(from).short.split(" ");
    const b = dayLabel(to).short;
    return a[1] === b.split(" ")[1] ? `${a[0]} – ${b}` : `${dayLabel(from).short} – ${b}`;
}

/* ---------- The Recent list ---------- */

export function relativeTime(iso: string, now: Date): string {
    const minutes = Math.round((now.getTime() - Date.parse(iso)) / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.round(hours / 24);
    return days === 1 ? "yesterday" : `${days}d ago`;
}

/** A Recent item's title: the headline of what it was about. */
export function historyTitle(item: ArtifactRequestHistoryItem): string {
    if (item.headline) return item.headline;
    return item.status === "FAILED" ? "Draft that didn’t finish" : "Untitled draft";
}

/** Status in words, never a coloured dot: "drafting…", "didn’t finish", or when it was made. */
export function historyStatus(item: ArtifactRequestHistoryItem, now: Date): string {
    if (item.status === "PENDING" || item.status === "GENERATING") return "drafting…";
    if (item.status === "FAILED") return isRetrying(item.status, item.createdAt, now) ? "trying again…" : "didn’t finish";
    return relativeTime(item.createdAt, now);
}

/* ---------- Naming the moments a request was drafted from ---------- */

export type NamedMoment = { headline: string; date: string; routine: boolean };

/** "Tue" for a day in this week; "Tue 8 Dec" for any other, so two Tuesdays never read the same. */
export function dayName(isoDate: string, today: string): string {
    const { weekday, short } = dayLabel(isoDate);
    return mondayOf(isoDate) === mondayOf(today) ? weekday : `${weekday} ${short}`;
}

/** "Tue · Renew sessions in middleware": a moment as a person would say it, never by its id. */
export function momentLabel(moment: NamedMoment, today: string): string {
    return `${dayName(moment.date, today)} · ${moment.routine ? "Housekeeping" : moment.headline}`;
}

/**
 * The window to look moments up in: the 31 days up to the request (the activity endpoint's limit). Picks are made
 * from this week and last week, so this covers them; anything older reads as "earlier work".
 */
export function lookupWindow(createdAt: string, timeZone: string): { from: string; to: string } {
    const to = localDate(new Date(createdAt), timeZone);
    return { from: addDays(to, -30), to };
}

/**
 * A request's heading. Picked moments are named by the first one, with how many more ("Renew sessions in
 * middleware", "and 2 more"); until the names arrive, or for a range, it is the scope ("This week", "3 moments").
 */
export function requestHeading(scope: ArtifactRequestScope | null, targets: Array<NamedMoment | undefined>): { title: string; more: number } {
    if (scope?.type === "CHANGE_SETS") {
        const first = targets.find((moment): moment is NamedMoment => Boolean(moment) && !moment!.routine) ?? targets.find(Boolean);
        if (first) return { title: first.routine ? "Housekeeping" : first.headline, more: targets.length - 1 };
    }
    return { title: scopeTitle(scope), more: 0 };
}

/** The status in the bar. With some formats signed and some not, it says how many: "1 of 2 signed". */
export function statusLabel(phase: RequestPhase, approved: number, requested: number): string {
    if (phase === "READY" && approved > 0) return `${approved} of ${requested} signed`;
    return phaseLabel[phase];
}
