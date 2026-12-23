// Demo and worst-case answers for the API calls the compose and request pages make. Same shapes as lib/api.ts.
// Worst-case values are ones GitHub or our own limits allow: 39-character logins and 100-character repository names
// (GitHub), 120-character headlines, 200 moments, 120-character angles, 400-character quotes, 3,000-character posts (ours).
import type { ActivityMoment, ActivitySummary, ArtifactCandidate, ArtifactRequestDetail, ArtifactRequestHistoryItem, AuthorizedRepository, CurrentUser, RepositoryActivity } from "@/lib/api";
import { addDays, browserTimeZone, localDate, mondayOf } from "@/lib/presentation";

export type Dataset = string;
export const composeStates = [["demo", "Demo data"], ["worst", "Worst case"], ["one", "One"], ["empty", "Empty"], ["huge", "200 pushes"], ["none", "No repos"], ["error", "Error"], ["paused", "Paused till"], ["off", "Switched off"], ["queue", "Queue down"], ["daily", "Daily limit"], ["monthly", "Monthly limit"], ["concurrent", "One at a time"], ["importing", "Just connected"], ["elsewhere", "Work elsewhere"], ["importing-quiet", "Connected, no work"], ["lastweek", "Only last week"]] as const;
export const requestStates = [["demo", "Demo data"], ["worst", "Worst case"], ["one", "One"], ["drafting", "Drafting"], ["retrying", "Trying again"], ["partial", "Half failed"], ["failed", "AI down"], ["rejected", "Rejected"], ["internal", "Our fault"], ["oldapi", "Old API"], ["signed", "Signed"], ["error", "Error"]] as const;

const uuid = (group: number, n: number) => `${String(group).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const today = () => localDate(new Date(), browserTimeZone());
const clip = (text: string) => text.length > 120 ? `${text.slice(0, 119)}…` : text;

/* ---------- Repositories and people ---------- */
const demoRepos: AuthorizedRepository[] = [["relay-labs", "relay-api"], ["relay-labs", "relay-web"], ["mayachen", "notes-app"]].map(([owner, name], i) => ({ id: uuid(1, i), githubRepoId: String(i), owner: owner!, name: name! }));
const worstNames: Array<[string, string]> = [
    ["northwind-industries-holdings-platform", "customer-notification-preferences-service-infrastructure"],
    ["northwind-industries-holdings-platform", "customer-notification-preferences-service-integration-tests"],
    ["northwind-industries-holdings-platform", "terraform-provider-northwind-internal-platform-infrastructure-modules-legacy-do-not-use-archived-23"],
    ["bartholomew-fitzgerald-northwind-indust", "x"],
    ["bartholomew-fitzgerald-northwind-indust", "dotfiles"],
    ["jo", ".github"],
];
const worstRepos: AuthorizedRepository[] = [...worstNames, ...Array.from({ length: 42 }, (_, i): [string, string] => ["jo", `experiment-${String(i + 1).padStart(2, "0")}`])]
    .map(([owner, name], i) => ({ id: uuid(2, i), githubRepoId: String(100 + i), owner, name }));
// States where starting a draft is refused. They start from demo data, so only the message under test is unusual.
const refusals = ["paused", "off", "queue", "daily", "monthly", "concurrent"];
// Someone who has just installed the app. Their work comes in newest day first, only in their second repository, or not at all.
export const justConnected = (data: Dataset) => ["importing", "elsewhere", "importing-quiet"].includes(data);
const openedAt = Date.now();
const imported = (date: string) => Date.now() - openedAt > 8_000 + 3_000 * Math.max(0, (Date.parse(today()) - Date.parse(date)) / 86_400_000);
const isPlain = (data: Dataset) => data === "demo" || refusals.includes(data) || justConnected(data) || data === "lastweek";
const repos = (data: Dataset) => data === "none" ? [] : isPlain(data) ? demoRepos : data === "one" ? demoRepos.slice(0, 1) : worstRepos;
const user = (data: Dataset): CurrentUser => ({ id: "u", githubName: isPlain(data) ? "mayachen" : data === "one" ? "j" : "bartholomew-fitzgerald-northwind-indust" });

/* ---------- Moments ---------- */
type Seed = { headline: string; commits?: number; add?: number; del?: number; routine?: boolean };
const demoSeeds: Seed[] = [{ headline: "Add rate limits to the public API", commits: 5, add: 214, del: 18 }, { headline: "Renew sessions in middleware", commits: 4, add: 96, del: 41 }, { headline: "Remove four route-level session checks", commits: 2, add: 12, del: 88 }, { headline: "Update dependencies", commits: 1, routine: true }];
const worstSeeds: Seed[] = [
    { headline: clip("Merge pull request #1284 from bartholomew-fitzgerald/feature/PLAT-9921-customer-notification-preferences-rollout-phase-2-final"), commits: 1284, add: 184_203, del: 97_211 },
    { headline: "fix", commits: 1, add: 1, del: 1 },
    { headline: "packages/notification-preferences/src/components/NotificationPreferencesDigestFrequencySelector.tsx", commits: 3, add: 48, del: 0 },
    { headline: "Untitled change", commits: 1, add: 0, del: 0 },
    { headline: "修复：用户在会话续期期间被意外登出的问题，并补充五分钟续期窗口的回归测试", commits: 2, add: 90, del: 12 },
    { headline: "إصلاح تسجيل الخروج المفاجئ أثناء تجديد الجلسة (PLAT-9921)", commits: 2, add: 33, del: 7 },
    { headline: "🐛 fix: escape `<script>` &amp; **bold** in digest e-mails", commits: 6, add: 310, del: 122 },
    { headline: clip("chore(deps): bump @aws-sdk/client-cognito-identity-provider from 3.988.0 to 3.1011.0 in /packages/infrastructure/identity"), commits: 1, add: 4, del: 4, routine: true },
    { headline: 'Revert "Revert "Add Benachrichtigungseinstellungen to the settings page""', commits: 1, add: 1042, del: 1042 },
];
const moment = (seed: Seed, date: string, n: number): ActivityMoment => ({
    changeSetId: uuid(3, Number(date.replaceAll("-", "")) * 1000 + n), headline: seed.headline, commitCount: seed.commits ?? 1, fileCount: 3, additions: seed.add ?? 1, deletions: seed.del ?? 1,
    firstCommitAt: `${date}T09:00:00Z`, lastCommitAt: `${date}T10:00:00Z`, commits: [], routine: seed.routine ?? false,
});
function seedsFor(data: Dataset, date: string): Seed[] {
    const weekday = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
    if (data === "empty" || data === "importing-quiet" || ((data === "importing" || data === "elsewhere") && !imported(date)) || (data === "lastweek" && date >= mondayOf(today()))) return [];
    if (data === "one") return weekday === 0 ? [{ headline: "fix", commits: 1, add: 1, del: 0 }] : [];
    if (isPlain(data)) return weekday === 0 ? [demoSeeds[0]!, demoSeeds[3]!] : weekday === 1 ? [demoSeeds[1]!] : weekday === 2 ? [demoSeeds[2]!] : [];
    if (data === "huge") return Array.from({ length: weekday < 3 ? 66 : 0 }, (_, i) => worstSeeds[i % worstSeeds.length]!);
    // One very busy day beside ordinary ones, as after a release.
    return weekday === 0 ? worstSeeds.slice(0, 4) : weekday === 1 ? Array.from({ length: 22 }, (_, i) => worstSeeds[(i + 4) % worstSeeds.length]!) : weekday === 2 ? worstSeeds.slice(4, 8) : weekday === 5 ? worstSeeds.slice(7, 8) : [];
}
function activity(data: Dataset, repositoryId: string, query: URLSearchParams): RepositoryActivity {
    const from = query.get("from")!, to = query.get("to")!;
    const days: RepositoryActivity["days"] = [];
    for (let date = from; date <= to; date = addDays(date, 1)) days.push({ date, moments: (data === "elsewhere" && repositoryId !== demoRepos[1]!.id ? [] : seedsFor(data, date)).map((seed, n) => moment(seed, date, n)) });
    const all = days.flatMap(day => day.moments);
    const sum = (pick: (item: ActivityMoment) => number) => all.reduce((total, item) => total + pick(item), 0);
    return { repository: repos(data).find(item => item.id === repositoryId) ?? demoRepos[0]!, range: { from, to, timeZone: browserTimeZone() }, totals: { moments: all.length, commits: sum(m => m.commitCount), additions: sum(m => m.additions), deletions: sum(m => m.deletions) }, truncated: data === "huge", days };
}
function summary(data: Dataset, query: URLSearchParams): ActivitySummary {
    const commits = isPlain(data) ? [22, 6, 0] : data === "one" ? [1] : data === "empty" ? [] : [12_843, 1, 310];
    return { range: { from: today(), to: today(), timeZone: browserTimeZone() }, repositories: repos(data).map((item, i) => {
        const worked = activity(data, item.id, query);
        const quiet = (justConnected(data) || data === "lastweek") && worked.days.every(day => !day.moments.length);
        return { id: item.id, moments: worked.totals.moments, commits: quiet ? 0 : commits[i] ?? 0, lastActivityAt: worked.days.findLast(day => day.moments.length)?.moments[0]!.lastCommitAt ?? null };
    }) };
}

/* ---------- Recent ---------- */
function recent(data: Dataset): ArtifactRequestHistoryItem[] {
    if (["empty", "none"].includes(data) || justConnected(data)) return [];
    const list = repos(data);
    const item = (n: number, rest: Partial<ArtifactRequestHistoryItem>): ArtifactRequestHistoryItem => ({ id: uuid(5, n), repository: list[n % list.length]!, scope: null, artifactTypes: ["X_POST"], approvedTypes: [], status: "COMPLETED", headline: "Renew sessions in middleware", createdAt: ago(60 * 26), ...rest });
    if (isPlain(data)) return [item(0, {}), item(1, { artifactTypes: ["X_POST", "LINKEDIN_POST"], approvedTypes: ["X_POST"], headline: "Add rate limits to the public API", createdAt: ago(180) })];
    if (data === "one") return [item(0, { headline: "fix", createdAt: ago(0) })];
    return [
        item(0, { headline: worstSeeds[0]!.headline, status: "GENERATING", artifactTypes: ["X_POST", "LINKEDIN_POST"], createdAt: ago(3) }),
        item(1, { headline: worstSeeds[2]!.headline, artifactTypes: ["X_POST", "LINKEDIN_POST"], approvedTypes: ["X_POST", "LINKEDIN_POST"], createdAt: ago(60 * 24 * 330) }),
        // Failed for good minutes ago: being recent must not read as "trying again…".
        item(2, { headline: null, status: "FAILED", willRetry: false, createdAt: ago(6) }),
        item(3, { headline: worstSeeds[5]!.headline, status: "FAILED", willRetry: true, createdAt: ago(8) }),
        item(4, { headline: "fix", createdAt: ago(0) }),
        // A worker that died: still GENERATING days later.
        item(5, { headline: worstSeeds[4]!.headline, status: "GENERATING", createdAt: ago(60 * 24 * 3) }),
    ];
}

/* ---------- One request ---------- */
const longQuote = "export const notificationPreferencesDigestFrequencySelectorOptions = Object.freeze({ immediately: { intervalInMilliseconds: 0, batchSize: 1 }, hourly: { intervalInMilliseconds: 3_600_000, batchSize: 50 }, daily: { intervalInMilliseconds: 86_400_000, batchSize: 500 }, weekly: { intervalInMilliseconds: 604_800_000, batchSize: 2_000 }, never: { intervalInMilliseconds: Number.POSITIVE_INFINITY, batchSize: 0 } })";
const pad = (text: string, length: number) => { let out = text; while (Array.from(out).length < length) out += ` ${text}`; return Array.from(out).slice(0, length).join(""); };
const linkedIn = pad("This week we finished moving 1,284 customers to the new notification preferences.\n\nWhat changed:\n• Digest e-mails escape user content\n• Sessions renew five minutes early\n• Four route-level checks are gone\n\nhttps://example.com/workspaces/northwind/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved\n\n", 3000);

function request(data: Dataset, id: string): ArtifactRequestDetail {
    const plain = isPlain(data) || data === "one";
    const monday = mondayOf(today());
    const named = activity(data === "one" ? "one" : plain ? "demo" : "worst", "", new URLSearchParams({ from: addDays(monday, -7), to: today() })).days.flatMap(day => day.moments);
    const older = Array.from({ length: 6 }, (_, n) => uuid(9, n));
    const picked = data === "one" ? named.slice(0, 1).map(m => m.changeSetId) : plain ? named.filter(m => !m.routine).slice(0, 3).map(m => m.changeSetId) : [...named.map(m => m.changeSetId), ...older];
    // The server reads 12 picked moments as the subject and at most 4 more as context.
    const targets = picked.slice(0, 12), context = data === "one" ? [] : plain ? [uuid(9, 0)] : older.slice(0, 4);
    const now = ago(1);
    const candidate = (n: number, type: ArtifactCandidate["type"], ordinal: number, angle: string, content: string, evidence: ArtifactCandidate["evidence"], status: ArtifactCandidate["status"] = "READY"): ArtifactCandidate =>
        ({ id: uuid(6, n), artifactRequestId: id, type, ordinal, angle, content, evidence, status, createdAt: now, updatedAt: now });
    const at = (n: number) => targets[n % targets.length]!;
    const base: ArtifactRequestDetail = {
        id, repositoryId: repos(data)[0]!.id, status: "COMPLETED", createdAt: now, updatedAt: now,
        instructions: plain ? (data === "one" ? null : "Lead with the session fix.") : pad("Please lead with the customer story, not the code.\nAvoid the words “seamless” and “robust”.\nLink: https://example.com/workspaces/northwind/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved\n", 900),
        scope: { type: "CHANGE_SETS", changeSetIds: picked }, artifactTypes: plain ? ["X_POST"] : ["X_POST", "LINKEDIN_POST"],
        changeSets: [...targets.map(target => ({ id: target, role: "TARGET" as const })), ...context.map(item => ({ id: item, role: "SUPPORTING" as const }))],
        candidates: [], artifacts: [],
    };
    if (data === "one") return { ...base, candidates: [candidate(1, "X_POST", 0, "Fix", "Fixed it.", [{ claim: "Fixed", changeSetId: at(0), quote: "fix: login" }])] };
    if (plain) return { ...base, candidates: [
        candidate(1, "X_POST", 0, "The fix", "Users were getting signed out mid-session because the cookie was only renewed after it expired. Renewal now runs five minutes early, once, in middleware.", [{ claim: "Renewal runs five minutes early", changeSetId: at(1), quote: "renewSessionIfExpiringWithin(5 * MINUTE)" }]),
        candidate(2, "X_POST", 1, "The clean-up", "Moving session renewal into middleware deletes four copies of the same check.", [{ claim: "Four checks removed", changeSetId: at(2), quote: "if (session.expired) await renew(session)" }]),
    ] };
    const x = candidate(1, "X_POST", 0, pad("Why moving 1,284 customers to notification preferences took four attempts and what the fifth one changed", 120),
        pad("🚢 Shipped notification preferences 👩🏽‍💻 https://example.com/workspaces/northwind/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments", 280),
        Array.from({ length: 9 }, (_, n) => ({ claim: n === 1 ? "NotificationPreferencesDigestFrequencySelector replaces the settings form" : "Digest frequency can be immediate, hourly, daily, weekly or never, and each has its own batch size", changeSetId: n % 4 === 3 ? context[0]! : at(n), quote: n % 2 ? "The citations section only moved on hover. It now steps through the three citations by\nitself while on screen" : longQuote })));
    const x2 = candidate(2, "X_POST", 1, "x", "It works now.", [{ claim: "It works", changeSetId: uuid(9, 99), quote: "itworksnow!!" }], "DISCARDED");
    const l = candidate(3, "LINKEDIN_POST", 0, "The whole story", linkedIn, x.evidence.slice(0, 2));
    if (data === "drafting") return { ...base, status: "GENERATING" };
    if (data === "retrying") return { ...base, status: "FAILED", willRetry: true };
    if (data === "failed") return { ...base, status: "FAILED", willRetry: false, failureReason: "AI_UNAVAILABLE" };
    if (data === "rejected") return { ...base, status: "FAILED", willRetry: false, failureReason: "DRAFTS_REJECTED" };
    if (data === "internal") return { ...base, status: "FAILED", willRetry: false, failureReason: "INTERNAL" };
    // An API older than #14 sends neither willRetry nor failureReason.
    if (data === "oldapi") return { ...base, status: "FAILED" };
    if (data === "partial") return { ...base, status: "FAILED", willRetry: true, candidates: [x] };
    if (data === "signed") return { ...base, candidates: [{ ...x, status: "SELECTED" }, l], artifacts: [{ id: uuid(7, 1), artifactRequestId: id, type: "X_POST", content: x.content, createdAt: now }] };
    return { ...base, candidates: [x, x2, l] };
}

/** Answers an API call from the dataset, at the same boundary the real API answers it. */
export function answer(data: Dataset, method: string, url: URL): Response {
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    const fail = (status: number, code: string, message: string) => json({ error: { code, message }, requestId: "00000000-0000-4000-8000-000000000000" }, status);
    const path = url.pathname;
    if (path === "/api/auth/me") return json(user(data));
    if (path === "/api/repositories") return json({ repositories: repos(data) });
    if (path === "/api/repositories/activity-summary") return json(summary(data, url.searchParams));
    if (method === "GET" && path === "/api/artifact-requests") return json({ items: recent(data), nextCursor: null });
    if (data === "error") return fail(500, "INTERNAL_ERROR", "An unexpected error occurred");
    const activityOf = path.match(/^\/api\/repositories\/([^/]+)\/activity$/);
    if (activityOf) return json(activity(data === "drafting" || data === "retrying" || data === "partial" || data === "failed" || data === "rejected" || data === "internal" || data === "oldapi" || data === "signed" ? "worst" : refusals.includes(data) ? "demo" : data, activityOf[1]!, url.searchParams));
    const requestOf = path.match(/^\/api\/artifact-requests\/([^/]+)$/);
    if (method === "GET" && requestOf) return json(request(data, requestOf[1]!));
    // Starting a draft while drafting is paused or switched off, the queue can't be reached, or a draft limit is used up.
    if (method === "POST" && path === "/api/artifact-requests") {
        if (data === "paused") return json({ error: { code: "GENERATION_PAUSED", message: "Drafting is paused right now. Please try again later.", details: { resumesAt: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1)).toISOString() } }, requestId: null }, 503);
        if (data === "off") return json({ error: { code: "GENERATION_PAUSED", message: "Drafting is paused right now. Please try again later.", details: { resumesAt: null } }, requestId: null }, 503);
        if (data === "queue") return fail(502, "UPSTREAM_PROVIDER_ERROR", "An upstream service could not complete the request");
        const limit = (resetsInMinutes: number) => json({ error: { code: "USAGE_LIMIT_REACHED", message: "You've reached your draft limit for now.", details: { limit: data.toUpperCase(), resetsAt: ago(-resetsInMinutes) } }, requestId: null }, 429);
        if (data === "daily") return limit(60 * 19);
        if (data === "monthly") return limit(60 * 24 * 14);
        if (data === "concurrent") return limit(9);
    }
    // Writes always fail here, which also shows each page's error state.
    return fail(422, "CANDIDATE_REJECTED", "Candidate evidence reference is not present in the supplied ChangeSet evidence");
}
