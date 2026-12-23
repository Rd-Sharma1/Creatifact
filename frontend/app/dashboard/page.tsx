"use client";

// Compose: the week as a calendar. Each day shows the moments (ChangeSets) that were pushed; you pick the ones to
// write about and they collect in the bar as chips, which read back as a sentence and draft. Picks survive switching
// weeks. The request names exactly what was picked (a CHANGE_SETS scope) and carries the user's time zone.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { HugeiconsIcon } from "@hugeicons/react";
import { Cancel01Icon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons";
import {
    ApiClientError,
    AuthenticationRequiredError,
    apiUrl,
    createArtifactRequest,
    getActivitySummary,
    getArtifactRequest,
    getRepositories,
    getRepositoryActivity,
    type ActivityMoment,
    type ActivitySummary,
    type ArtifactType,
    type AuthorizedRepository,
    type CurrentUser,
    type RepositoryActivity,
} from "@/lib/api";
import { initializeWorkspace } from "@/lib/workspaceInitialization";
import { browserTimeZone, dayLabel, dayName, formatCount, localDate, lookupWindow, mondayOf, PRIVACY_LINE, retrySelection, startFailure, momentCount, week, weekSpan, type WeekChoice } from "@/lib/presentation";
import { openingFor, openingRange } from "@/lib/opening";
import { IMPORT_POLL_MS, IMPORTING_LINE, importWindowEnd, notYetLine, rememberInstall } from "@/lib/recentImport";
import { AppShell } from "@/components/desk/AppShell";
import { Subtle, Swap } from "@/components/desk/motion";
import "./compose.css";

type PageState = "loading" | "ready" | "error";
type Picked = { moment: ActivityMoment; date: string };

/** Generation reads at most this many picked moments as its subject (WorkHistoryRetriever's cap). */
const TARGET_CAP = 12;
/** A busy day shows this many pushes until asked for the rest. */
const DAY_CAP = 8;
/** Opening on the right week is worth a short wait, not a stalled page. */
const OPENING_WAIT_MS = 3_000;
/** Coming back to the tab looks again at most this often. */
const RETURN_CHECK_MS = 10_000;
const REMEMBERED_REPOSITORY = "creatifact:repository";

function rememberedRepository(): string | null {
    try { return window.localStorage.getItem(REMEMBERED_REPOSITORY); } catch { return null; }
}

/** Where there is work, across both weeks. Null when it can't be told in time; the page then opens as it always did. */
function workSummary(today: string, timeZone: string): Promise<ActivitySummary | null> {
    return Promise.race([
        getActivitySummary({ ...openingRange(today), timeZone }).catch(() => null),
        new Promise<null>(resolve => setTimeout(() => resolve(null), OPENING_WAIT_MS)),
    ]);
}

function Ico({ icon, size = 16 }: { icon: typeof Cancel01Icon; size?: number }) {
    return <HugeiconsIcon icon={icon} size={size} aria-hidden="true" />;
}

export default function ComposePage() {
    const router = useRouter();
    const [state, setState] = useState<PageState>("loading");
    const [user, setUser] = useState<CurrentUser | null>(null);
    const [repositories, setRepositories] = useState<AuthorizedRepository[]>([]);
    const [repositoryId, setRepositoryId] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [timeZone] = useState(browserTimeZone);
    const [today] = useState(() => localDate(new Date(), browserTimeZone()));
    const [choice, setChoice] = useState<WeekChoice>("THIS_WEEK");
    const [direction, setDirection] = useState<1 | -1>(1);
    const [activity, setActivity] = useState<{ key: string; data: RepositoryActivity | null; error: string | null } | null>(null);
    const [attempt, setAttempt] = useState(0);
    /** While set, the user has only just connected their repositories and an empty week may simply not be read yet. */
    const [importEnds, setImportEnds] = useState<number | null>(null);
    /** Connected minutes ago, so an empty week is never called "nothing pushed": the import may be slow or have failed. */
    const [justConnected, setJustConnected] = useState(false);
    /** Once the user has chosen a repository, a week or some work, the page never moves them. */
    const touched = useRef(false);
    const [openDays, setOpenDays] = useState<Set<string>>(new Set());
    const [picked, setPicked] = useState<Map<string, Picked>>(new Map());
    const [formats, setFormats] = useState<ArtifactType[]>(["X_POST"]);
    const [note, setNote] = useState("");
    const [submitting, setSubmitting] = useState(false);

    const loadWorkspace = useCallback(async () => {
        setState("loading");
        setError(null);
        try {
            const [workspace, summary] = await Promise.all([initializeWorkspace(), workSummary(today, timeZone)]);
            setUser(workspace.user);
            setRepositories(workspace.repositories);
            // "Try again" brings its own repository and week.
            if (new URLSearchParams(window.location.search).has("retry")) touched.current = true;
            const opening = openingFor(workspace.repositories, summary, { rememberedId: rememberedRepository() }, today, timeZone);
            setRepositoryId(shownNow => shownNow || opening.repositoryId);
            if (!touched.current) setChoice(opening.week);
            try {
                const ends = importWindowEnd(window.sessionStorage, workspace.user.id, workspace.repositories.length > 0, Date.now());
                setJustConnected(ends !== null);
                setImportEnds(ends !== null && ends > Date.now() ? ends : null);
            } catch { /* storage unavailable: show the week as it is */ }
            setState("ready");
        } catch (reason) {
            if (reason instanceof AuthenticationRequiredError || (reason instanceof ApiClientError && reason.status === 401)) {
                router.replace("/");
                return;
            }
            setError(reason instanceof Error ? reason.message : "The workspace could not be loaded.");
            setState("error");
        }
    }, [router, today, timeZone]);

    useEffect(() => { void loadWorkspace(); }, [loadWorkspace]);

    // "Try again" on a failed request lands here with ?retry=<id>: the same repository, picks, formats and note come back,
    // ready to start a new request. The old one is never retried.
    const restoring = useRef<string | null>(null);
    useEffect(() => {
        if (state !== "ready" || restoring.current !== null) return;
        const id = new URLSearchParams(window.location.search).get("retry");
        restoring.current = id ?? "";
        if (!id) return;
        void (async () => {
            try {
                const request = await getArtifactRequest(id);
                const repository = repositories.find(item => item.id === request.repositoryId);
                if (!repository) return;
                const zone = browserTimeZone();
                const activity = await getRepositoryActivity(repository.id, { ...lookupWindow(request.createdAt, zone), timeZone: zone });
                const found = new Map(activity.days.flatMap(day => day.moments.map(moment => [moment.changeSetId, { moment, date: day.date }] as const)));
                const ids = retrySelection(request);
                const restored = ids.flatMap(changeSetId => found.get(changeSetId) ?? []);
                setRepositoryId(repository.id);
                try { window.localStorage.setItem(REMEMBERED_REPOSITORY, repository.id); } catch { /* nothing to remember */ }
                setPicked(new Map(restored.map(item => [item.moment.changeSetId, item])));
                setFormats(request.artifactTypes.length ? request.artifactTypes : ["X_POST"]);
                setNote(request.instructions ?? "");
                // Open the week the picks are in, if none are in this one.
                if (restored.length && restored.every(item => mondayOf(item.date) < mondayOf(today))) { setDirection(-1); setChoice("LAST_WEEK"); }
                if (restored.length < ids.length) setError(`Some of that work is no longer in ${repository.name}. Pick again from the week.`);
            } catch (reason) {
                if (reason instanceof AuthenticationRequiredError) router.replace("/");
                // Otherwise start from an empty selection, as on any visit.
            } finally {
                window.history.replaceState(null, "", window.location.pathname);
            }
        })();
    }, [state, repositories, today, router]);

    const shown = useMemo(() => week(choice, today), [choice, today]);
    const thisWeek = useMemo(() => week("THIS_WEEK", today), [today]);
    const lastWeek = useMemo(() => week("LAST_WEEK", today), [today]);
    const key = `${repositoryId}:${shown.from}:${shown.to}`;

    // The shown week's moments. Requests that come back late for a week you've left are dropped by the key.
    useEffect(() => {
        if (!repositoryId) return;
        let active = true;
        getRepositoryActivity(repositoryId, { from: shown.from, to: shown.to, timeZone })
            .then(data => { if (active) setActivity({ key, data, error: null }); })
            .catch(reason => {
                if (!active) return;
                if (reason instanceof AuthenticationRequiredError) { router.replace("/"); return; }
                // A failed re-check keeps the week that is already on screen.
                setActivity(shownNow => shownNow?.key === key && shownNow.data
                    ? { ...shownNow }
                    : { key, data: null, error: reason instanceof Error ? reason.message : "This week could not be loaded." });
            });
        return () => { active = false; };
    }, [key, repositoryId, shown.from, shown.to, timeZone, router, attempt]);

    const current = activity?.key === key ? activity : null;

    const empty = current !== null && !current.error && !current.data?.totals.moments;

    // Look again at the shown week. If it is empty and the user hasn't chosen anything, go where the work is.
    const lookAgain = useCallback((among: AuthorizedRepository[] = repositories) => {
        setAttempt(value => value + 1);
        if (!empty || touched.current) return;
        void workSummary(today, timeZone).then(summary => {
            if (!summary || touched.current) return;
            const opening = openingFor(among, summary, { rememberedId: rememberedRepository(), shownId: repositoryId }, today, timeZone);
            setRepositoryId(opening.repositoryId);
            setChoice(opening.week);
        });
    }, [empty, repositories, repositoryId, today, timeZone]);

    // Back in the tab with nothing to show: work may have been pushed, or repositories added on GitHub, in the meantime.
    const lastReturn = useRef(0);
    useEffect(() => {
        if (state !== "ready" || (repositories.length > 0 && !empty)) return;
        const onReturn = () => {
            if (document.visibilityState !== "visible" || Date.now() - lastReturn.current < RETURN_CHECK_MS) return;
            lastReturn.current = Date.now();
            void getRepositories().then(({ repositories: latest }) => latest, () => repositories).then(latest => {
                if (!repositoryId) { if (latest.length) void loadWorkspace(); return; }
                // The repository on screen stays in the list, even if access to it was just taken away.
                const changed = latest.map(item => item.id).join() !== repositories.map(item => item.id).join();
                const usable = changed && latest.some(item => item.id === repositoryId) ? latest : repositories;
                if (usable !== repositories) setRepositories(usable);
                lookAgain(usable);
            });
        };
        window.addEventListener("focus", onReturn);
        document.addEventListener("visibilitychange", onReturn);
        return () => { window.removeEventListener("focus", onReturn); document.removeEventListener("visibilitychange", onReturn); };
    }, [state, empty, repositories, repositoryId, lookAgain, loadWorkspace]);

    // Just connected: look again a few seconds after each answer, so work shows up as it is read. The last look is at
    // the end of the window; after it, the week is shown as it is. Days arrive one by one, so finding some doesn't stop it.
    useEffect(() => {
        if (importEnds === null || !current) return;
        const left = importEnds - Date.now();
        if (left <= 0) { setImportEnds(null); return; }
        const timer = setTimeout(() => lookAgain(), Math.min(IMPORT_POLL_MS, left));
        return () => clearTimeout(timer);
    }, [importEnds, current, lookAgain]);
    const byDate = useMemo(() => new Map((current?.data?.days ?? []).map(day => [day.date, day.moments])), [current]);
    const hasWork = (current?.data?.totals.moments ?? 0) > 0;
    const importing = importEnds !== null && !hasWork && !current?.error;
    const repository = repositories.find(item => item.id === repositoryId);
    const chosen = [...picked.values()];
    const thisWeekWork = choice === "THIS_WEEK" && current?.data
        ? current.data.days.flatMap(day => day.moments.filter(item => !item.routine).map(moment => ({ moment, date: day.date })))
        : [];

    // FLIP: a picked card's chip plays from where the card was into the bar, so you see where your pick went.
    // Keyed by moment, so a flight is queued once however many times React runs the update.
    const cardRefs = useRef(new Map<string, HTMLElement>());
    const chipRefs = useRef(new Map<string, HTMLElement>());
    const flying = useRef(new Map<string, DOMRect>());
    useLayoutEffect(() => {
        if (!flying.current.size) return;
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        // Measure every landing spot before any chip moves, so one flight never skews the next.
        const flights = [...flying.current].flatMap(([id, from]) => {
            const chip = chipRefs.current.get(id);
            return chip ? [{ chip, from, to: chip.getBoundingClientRect() }] : [];
        });
        flying.current.clear();
        for (const { chip, from, to } of flights) {
            if (reduce) {
                chip.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease" });
                continue;
            }
            const dx = from.left + from.width / 2 - (to.left + to.width / 2);
            const dy = from.top + from.height / 2 - (to.top + to.height / 2);
            // 400ms on the drawer curve: long enough to follow with the eye, and it lands softly.
            chip.animate([
                { transform: `translate(${dx}px, ${dy}px) scale(0.92)`, opacity: 0.4 },
                { transform: "translate(0, 0) scale(1)", opacity: 1 },
            ], { duration: 400, easing: "cubic-bezier(0.32, 0.72, 0, 1)" });
        }
    });

    function launch(id: string) {
        const card = cardRefs.current.get(id);
        if (card) flying.current.set(id, card.getBoundingClientRect());
    }
    function toggle(moment: ActivityMoment, date: string) {
        touched.current = true;
        setError(null);
        if (!picked.has(moment.changeSetId)) launch(moment.changeSetId);
        setPicked(currentPicks => {
            const next = new Map(currentPicks);
            if (next.has(moment.changeSetId)) next.delete(moment.changeSetId);
            else next.set(moment.changeSetId, { moment, date });
            return next;
        });
    }
    function pickDay(date: string, allOn: boolean) {
        touched.current = true;
        setError(null);
        const work = (byDate.get(date) ?? []).filter(item => !item.routine);
        if (!allOn) for (const item of work) if (!picked.has(item.changeSetId)) launch(item.changeSetId);
        setPicked(currentPicks => {
            const next = new Map(currentPicks);
            for (const item of work) {
                if (allOn) next.delete(item.changeSetId);
                else if (!next.has(item.changeSetId)) next.set(item.changeSetId, { moment: item, date });
            }
            return next;
        });
    }
    function startWithThisWeek() {
        touched.current = true;
        setError(null);
        for (const item of thisWeekWork) if (!picked.has(item.moment.changeSetId)) launch(item.moment.changeSetId);
        setPicked(currentPicks => {
            const next = new Map(currentPicks);
            for (const item of thisWeekWork) if (!next.has(item.moment.changeSetId)) next.set(item.moment.changeSetId, item);
            return next;
        });
    }
    function switchWeek(next: WeekChoice) {
        touched.current = true;
        if (next === choice) return;
        setDirection(next === "THIS_WEEK" ? 1 : -1);
        setChoice(next);
    }
    function chooseRepository(id: string) {
        touched.current = true;
        if (id === repositoryId) return;
        setRepositoryId(id);
        setPicked(new Map());
        setOpenDays(new Set());
        setError(null);
        try { window.localStorage.setItem(REMEMBERED_REPOSITORY, id); } catch { /* storage unavailable: nothing to remember */ }
    }
    function toggleFormat(type: ArtifactType) {
        setFormats(currentFormats => currentFormats.includes(type) ? currentFormats.filter(item => item !== type) : [...currentFormats, type]);
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!chosen.length || !formats.length || !repository) return;
        setSubmitting(true);
        setError(null);
        try {
            const created = await createArtifactRequest({
                repositoryId,
                artifactTypes: formats,
                scope: { type: "CHANGE_SETS", changeSetIds: chosen.map(item => item.moment.changeSetId) },
                instructions: note.trim() || undefined,
                timeZone,
            });
            router.push(`/dashboard/requests/${encodeURIComponent(created.id)}`);
        } catch (reason) {
            if (reason instanceof AuthenticationRequiredError) { router.replace("/"); return; }
            // The picks, formats and note stay as they are, so trying again is one click.
            const told = reason instanceof ApiClientError ? startFailure(reason, new Date(), timeZone) : null;
            setError(told ?? (reason instanceof ApiClientError && reason.code === "NOT_FOUND"
                ? `Some of that work is no longer in ${repository.name}. Pick again from the week.`
                : reason instanceof Error ? reason.message : "The request could not be created."));
            setSubmitting(false);
        }
    }

    return (
        <AppShell user={user} repositories={repositories} current="compose" selectedRepositoryId={repositoryId} onSelectRepository={chooseRepository} refreshKey={attempt}
            crumbs={<b>Compose</b>} end={repository ? <span className="dk-mono">{repository.owner}/{repository.name}</span> : undefined}>
            {state === "loading" && <p className="dk-loading" role="status">Opening your workspace…</p>}

            {state === "error" && (
                <section className="dk-empty m-fade" role="alert">
                    <p className="dk-kicker">Workspace unavailable</p>
                    <h1 className="dk-h2">We couldn’t reach your workspace.</h1>
                    <p className="dk-standfirst">{error}</p>
                    <button type="button" className="dk-btn dk-btn-quiet dk-btn-lg m-press" style={{ marginTop: 24 }} onClick={() => void loadWorkspace()}>Try again</button>
                </section>
            )}

            {state === "ready" && user && repositories.length === 0 && (
                <section className="dk-empty m-fade">
                    <p className="dk-kicker">One step left</p>
                    <h1 className="dk-h2">Connect the history you want to write from.</h1>
                    <p className="dk-standfirst">Install the Creatifact GitHub App on your account or an organization. The repositories you allow will appear in the sidebar.</p>
                    <form action={apiUrl("/api/auth/github/install")} method="post" style={{ marginTop: 24 }}
                        onSubmit={() => { try { rememberInstall(window.sessionStorage, user.id, Date.now()); } catch { /* the week will simply start empty */ } }}>
                        <button type="submit" className="dk-btn dk-btn-primary dk-btn-lg m-press">Install the GitHub App</button>
                    </form>
                </section>
            )}

            {state === "ready" && user && repository && (
                <div className="bd m-fade">
                    <header className="bd-head">
                        <div>
                            <h1 className="bd-title">What did you ship?</h1>
                            <p className="bd-lede" role="status">{importing
                                ? <span className="m-shimmer" data-text={IMPORTING_LINE}>{IMPORTING_LINE}</span>
                                : "Tap the work you want in the post. It collects below."}</p>
                        </div>
                        <div className="bd-weeks" role="tablist" aria-label="Week">
                            <span className="bd-weeks-pill" data-at={choice === "THIS_WEEK" ? 1 : 0} aria-hidden="true" />
                            <button type="button" role="tab" aria-selected={choice === "LAST_WEEK"} className="bd-week m-press" onClick={() => switchWeek("LAST_WEEK")}>
                                <span>Last week</span><span className="bd-week-dates">{weekSpan(lastWeek.from, lastWeek.to)}</span>
                            </button>
                            <button type="button" role="tab" aria-selected={choice === "THIS_WEEK"} className="bd-week m-press" onClick={() => switchWeek("THIS_WEEK")}>
                                <span>This week</span><span className="bd-week-dates">{weekSpan(thisWeek.days[0]!, thisWeek.days[6]!)}</span>
                            </button>
                        </div>
                    </header>

                    {current?.error && (
                        <section className="bd-failed m-fade" role="alert">
                            <p>We couldn’t load {choice === "THIS_WEEK" ? "this week" : "last week"}’s work. It may be a brief problem on our side or your connection.</p>
                            <button type="button" className="dk-btn dk-btn-quiet m-press" onClick={() => { setActivity(null); setAttempt(value => value + 1); }}>Try again</button>
                        </section>
                    )}

                    {/* Keyed by week and repository: the days slide in from the side they are on. */}
                    {!current?.error && <div key={key} className="bd-board" style={{ "--dir": direction } as CSSProperties} aria-busy={!current || undefined}>
                        {shown.days.map((date, index) => {
                            const label = dayLabel(date);
                            const moments = byDate.get(date) ?? [];
                            const future = date > today;
                            const work = moments.filter(item => !item.routine);
                            // Never hide just one behind "Show 1 more": the button would take its place.
                            const capped = moments.length > DAY_CAP + 1 && !openDays.has(date);
                            const visible = capped ? moments.slice(0, DAY_CAP) : moments;
                            const allOn = work.length > 0 && work.every(item => picked.has(item.changeSetId));
                            return (
                                <section key={date} className="bd-col" data-today={date === today || undefined} data-future={future || undefined} style={{ "--i": index } as CSSProperties} aria-label={`${label.weekday} ${label.short}`}>
                                    <header className="bd-col-head">
                                        <b>{label.weekday}</b><span>{label.short}</span>
                                        {work.length > 1 && <button type="button" className="bd-col-all m-press" onClick={() => pickDay(date, allOn)}>{allOn ? "None" : "All"}</button>}
                                    </header>
                                    {/* Just connected: a day without work may simply not have been read. */}
                                    {current?.data && !justConnected && !future && moments.length === 0 && <p className="bd-none">Nothing pushed</p>}
                                    {visible.map(item => {
                                        const on = picked.has(item.changeSetId);
                                        return (
                                            <button key={item.changeSetId} ref={element => { if (element) cardRefs.current.set(item.changeSetId, element); else cardRefs.current.delete(item.changeSetId); }}
                                                type="button" className="bd-card m-press" data-routine={item.routine || undefined} aria-pressed={on} onClick={() => toggle(item, date)}>
                                                <span className="bd-card-check"><Ico icon={CheckmarkCircle02Icon} /></span>
                                                <span className="bd-card-title" title={item.routine ? undefined : item.headline}>{item.routine ? "Housekeeping" : item.headline}</span>
                                                <span className="bd-card-meta" title={item.routine ? item.headline : undefined}>{item.routine ? item.headline : `${formatCount(item.commitCount)} ${item.commitCount === 1 ? "commit" : "commits"}`}</span>
                                                {!item.routine && <span className="bd-card-lines"><i className="bd-add">+{formatCount(item.additions)}</i> <i className="bd-del">−{formatCount(item.deletions)}</i></span>}
                                            </button>
                                        );
                                    })}
                                    {capped && <button type="button" className="bd-more m-press" onClick={() => setOpenDays(days => new Set(days).add(date))}>Show {moments.length - DAY_CAP} more</button>}
                                </section>
                            );
                        })}
                    </div>}
                    {current?.data && !hasWork && !importing && <p className="bd-quiet">{justConnected
                        ? notYetLine(choice === "THIS_WEEK" ? "this week" : "last week")
                        : `Nothing was pushed to ${repository.name} ${choice === "THIS_WEEK" ? "this week" : "last week"}.`}</p>}
                    {current?.data?.truncated && <p className="bd-quiet">This week has more than Creatifact can show at once; the newest are here.</p>}

                    <form className="bd-bar" onSubmit={submit} aria-label="New request">
                        {chosen.length === 0 ? (
                            <div className="bd-bar-empty">
                                <span className="bd-bar-hint">Nothing picked yet.</span>
                                {thisWeekWork.length > 0 && <button type="button" className="dk-btn dk-btn-quiet m-press" onClick={startWithThisWeek}>Start with all of this week’s work</button>}
                            </div>
                        ) : (
                            <>
                                <ul className="bd-chips" aria-label="Picked work">
                                    {chosen.map(({ moment, date }) => (
                                        <li key={moment.changeSetId} ref={element => { if (element) chipRefs.current.set(moment.changeSetId, element); else chipRefs.current.delete(moment.changeSetId); }} className="bd-chip">
                                            <span className="bd-chip-day">{dayName(date, today)}</span>
                                            <span className="bd-chip-title" title={moment.headline}>{moment.routine ? "Housekeeping" : moment.headline}</span>
                                            <button type="button" className="bd-chip-x m-press" aria-label={`Take out ${moment.headline}`} onClick={() => toggle(moment, date)}><Ico icon={Cancel01Icon} size={12} /></button>
                                        </li>
                                    ))}
                                </ul>
                                <div className="bd-bar-row">
                                    <div className="bd-bar-sentence">
                                        Write{" "}
                                        <button type="button" className="dk-slot" aria-pressed={formats.includes("X_POST")} onClick={() => toggleFormat("X_POST")}>an X post</button>
                                        {" "}and{" "}
                                        <button type="button" className="dk-slot" aria-pressed={formats.includes("LINKEDIN_POST")} onClick={() => toggleFormat("LINKEDIN_POST")}>a LinkedIn post</button>
                                        {" "}about <b className="bd-count"><Subtle value={chosen.length} /> {momentCount(chosen.length).split(" ")[1]}</b> in {repository.name}.
                                    </div>
                                    <input className="bd-note" value={note} onChange={event => setNote(event.target.value)} placeholder="Anything to emphasise?" aria-label="A note for the drafts (optional)" />
                                    <button type="submit" className="dk-btn dk-btn-primary dk-btn-lg m-press" disabled={!formats.length || submitting}>
                                        <Swap k={submitting ? "busy" : "idle"}>{submitting ? "Starting the draft…" : "Draft the proofs"}</Swap>
                                    </button>
                                </div>
                                <p className="bd-privacy">{PRIVACY_LINE}</p>
                                {formats.length === 0 && <p className="bd-cap">Pick at least one format.</p>}
                                {chosen.length > TARGET_CAP && <p className="bd-cap">Drafts focus on {TARGET_CAP} moments at most; the rest add context.</p>}
                            </>
                        )}
                        {error && <p role="alert" className="dk-alert">{error}</p>}
                    </form>
                </div>
            )}
        </AppShell>
    );
}
