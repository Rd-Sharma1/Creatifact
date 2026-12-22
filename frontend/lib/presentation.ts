import type { ArtifactCandidate, ArtifactRequestDetail, ArtifactRequestHistoryItem, ArtifactRequestScope, ArtifactRequestStatus, ArtifactType, FailureReason } from "./api";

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

/** Whether the server will try a failed request again. It says so in `willRetry`; without that, promise nothing. */
export function isRetrying(request: { status: ArtifactRequestStatus; willRetry?: boolean }): boolean {
    return request.status === "FAILED" && request.willRetry === true;
}

/* ---------- When drafting can't go on (wording approved 2026-12-21) ---------- */

/** What a request that failed for good says. A missing reason (an older API) reads as our fault. */
export function failureMessage(reason: FailureReason | null | undefined): string {
    if (reason === "AI_UNAVAILABLE") return "The AI service didn’t respond. Try again in a few minutes.";
    if (reason === "DRAFTS_REJECTED") return "We couldn’t back up every claim with your code, so we didn’t show those drafts. Try again, or pick different work.";
    return "Something went wrong on our side. Your selection is still here, so you can try again.";
}

/** When drafting resumes, in the user's zone: "05:30" later today, "Tue 22 Dec, 05:30" on another day. */
export function resumeTime(resumesAt: string, now: Date, timeZone: string): string {
    const at = new Date(resumesAt);
    const time = at.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" });
    if (localDate(at, timeZone) === localDate(now, timeZone)) return time;
    return `${at.toLocaleDateString("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}

/** What reaching a draft limit says (wording approved 2026-12-22). Without a reset time it doesn't guess one. */
function limitMessage(limit: unknown, resetsAt: string | null, now: Date, timeZone: string): string | null {
    if (limit === "DAILY") return `You’ve used today’s drafts.${resetsAt ? ` Your next one is free at ${resumeTime(resetsAt, now, timeZone)}.` : ""}`;
    if (limit === "MONTHLY") {
        const date = resetsAt && new Date(resetsAt).toLocaleDateString("en-GB", { timeZone, day: "numeric", month: "short" });
        return `You’ve used this month’s free drafts.${date ? ` More on ${date}.` : ""}`;
    }
    if (limit === "CONCURRENT") return "One draft at a time. We’ll finish this one first.";
    return null;
}

/** What creating a request says when the server won't start one: paused, a draft limit, or out of order on our side. Null for anything else. */
export function startFailure(error: { status: number; code: string; details: Record<string, unknown> }, now: Date, timeZone: string): string | null {
    if (error.code === "GENERATION_PAUSED") {
        const resumesAt = typeof error.details.resumesAt === "string" ? error.details.resumesAt : null;
        return resumesAt
            ? `We’ve reached today’s drafting capacity. Try again after ${resumeTime(resumesAt, now, timeZone)}.`
            : "Drafting is paused right now. Please try again later.";
    }
    if (error.code === "USAGE_LIMIT_REACHED") {
        return limitMessage(error.details.limit, typeof error.details.resetsAt === "string" ? error.details.resetsAt : null, now, timeZone);
    }
    if (error.code === "UPSTREAM_PROVIDER_ERROR" || error.status >= 500) return failureMessage("INTERNAL");
    return null;
}

/** The moments a new attempt should start from: the ones picked, or, for a range, the ones it was drafted about. */
export function retrySelection(request: Pick<ArtifactRequestDetail, "scope" | "changeSets">): string[] {
    if (request.scope?.type === "CHANGE_SETS") return request.scope.changeSetIds;
    return request.changeSets.filter(item => item.role === "TARGET").map(item => item.id);
}

/** Shown beside the Draft action and on the landing page. */
export const PRIVACY_LINE = "To write drafts, Creatifact sends commit messages and code changes from the repo you pick to an open AI model hosted by Cloudflare, which doesn’t train on them. We never send the whole repository, and we never post for you.";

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
    if (item.status === "FAILED") return isRetrying(item) ? "trying again…" : "didn’t finish";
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
