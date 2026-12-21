"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useParams, useRouter } from "next/navigation";
import {
    ApiClientError,
    AuthenticationRequiredError,
    discardCandidate,
    editCandidate,
    getArtifactRequest,
    getRepositoryActivity,
    selectCandidate,
    type Artifact,
    type ArtifactCandidate,
    type ArtifactRequestDetail,
    type ArtifactType,
    type AuthorizedRepository,
    type ChangeSetRole,
    type CurrentUser,
} from "@/lib/api";
import { initializeWorkspace } from "@/lib/workspaceInitialization";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArchiveArrowDownIcon, Copy01Icon, NewTwitterIcon, PencilEdit01Icon, SignatureIcon } from "@hugeicons/core-free-icons";
import { arrangeProofs, browserTimeZone, failureMessage, characterCount, isRetrying, localDate, lookupWindow, momentCount, momentLabel, quoteOpening, requestHeading, requestPhase, roman, scopePhrase, statusLabel, typeLimit, typeName, type NamedMoment, type RequestPhase } from "@/lib/presentation";
import { AppShell } from "@/components/desk/AppShell";
import { Shimmer, Swap } from "@/components/desk/motion";

const POLL_MS = 4000;
const RETRY_POLL_MS = 15_000;
const terminal = (status: ArtifactRequestDetail["status"]) => status === "COMPLETED" || status === "FAILED";
const phaseTone: Record<RequestPhase, string> = { QUEUED: "run", DRAFTING: "run", RETRYING: "run", READY: "ok", SIGNED: "ok", FAILED: "bad" };
/** A request from many picks names this many until asked for the rest. */
const FROM_CAP = 5;
/** A headline longer than this is set a size smaller. */
const LONG_HEADING = 60;
const STAGGER = [0, 40, 80];

function Ico({ icon }: { icon: typeof SignatureIcon }) {
    return <HugeiconsIcon icon={icon} size={15} aria-hidden="true" />;
}

/** A source's quote: long ones open on request, so the notes don't outgrow the post. */
function Quote({ text }: { text: string }) {
    const [open, setOpen] = useState(false);
    const opening = quoteOpening(text);
    return (
        <>
            <q>{opening && !open ? opening : text}</q>
            {opening && <button type="button" className="dk-more" aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "Show less" : "Show all"}</button>}
        </>
    );
}

type ProofProps = {
    candidate: ArtifactCandidate;
    number: number;
    actionable: boolean;
    artifact: Artifact | undefined;
    roles: Map<string, ChangeSetRole>;
    names: Map<string, NamedMoment>;
    today: string;
    /** Runs an action; resolves to what went wrong, or null when it worked. */
    run: (operation: () => Promise<unknown>) => Promise<string | null>;
    requestId: string;
};

function Proof({ candidate, number, actionable, artifact, roles, names, today, run, requestId }: ProofProps) {
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(candidate.content);
    const [busy, setBusy] = useState<"save" | "sign" | "discard" | null>(null);
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(copyTimer.current), []);

    // The editor is as tall as its text (up to the stylesheet's max-height), so a long post isn't edited through a slot.
    const editor = useRef<HTMLTextAreaElement>(null);
    useLayoutEffect(() => {
        const box = editor.current;
        if (!editing || !box) return;
        box.style.height = "auto";
        box.style.height = `${box.scrollHeight}px`;
    }, [editing, draft]);

    const signed = candidate.status === "SELECTED";
    const discarded = candidate.status === "DISCARDED";
    const limit = typeLimit[candidate.type];
    const count = characterCount(editing ? draft : candidate.content);
    const finalText = signed && artifact ? artifact.content : candidate.content;

    async function act(kind: "save" | "sign" | "discard", operation: () => Promise<unknown>) {
        setBusy(kind);
        setFailure(null);
        const problem = await run(operation);
        setBusy(null);
        setConfirmDiscard(false);
        setFailure(problem);
        if (!problem) setEditing(false);
    }

    async function copy() {
        try {
            await navigator.clipboard.writeText(finalText);
            setCopied(true);
            clearTimeout(copyTimer.current);
            copyTimer.current = setTimeout(() => setCopied(false), 1600);
        } catch {
            setCopied(false);
        }
    }

    return (
        <article className="dk-proof" data-signed={signed || undefined} data-discarded={discarded || undefined} aria-label={`Proof ${roman(number)}`}>
            <span className="dk-proof-n" aria-hidden="true">{roman(number)}</span>
            <div>
                <p className="dk-proof-meta">{candidate.angle} · <span data-over={count > limit || undefined}>{count}/{limit}</span>{discarded && " · set aside"}</p>
                {editing ? (
                    <textarea ref={editor} autoFocus className="dk-edit" maxLength={limit} value={draft} onChange={event => setDraft(event.target.value)} aria-label={`Edit proof ${roman(number)}`} />
                ) : (
                    <p className="dk-proof-text">{finalText}{candidate.evidence.length > 0 && <sup>{candidate.evidence.map((_, i) => i + 1).join(",")}</sup>}</p>
                )}
                <div className="dk-actions">
                    {signed ? (
                        <>
                            <span className="dk-stamp">Signed off</span>
                            <button type="button" className="dk-btn dk-btn-quiet m-press" onClick={() => void copy()}><Ico icon={Copy01Icon} /><Swap k={copied ? "copied" : "copy"}>{copied ? "Copied" : "Copy"}</Swap></button>
                            {candidate.type === "X_POST" && <a className="dk-btn dk-btn-primary m-press" target="_blank" rel="noreferrer" href={`https://x.com/intent/post?text=${encodeURIComponent(finalText)}`}><Ico icon={NewTwitterIcon} />Open in X</a>}
                        </>
                    ) : !actionable ? null : editing ? (
                        <>
                            <button type="button" className="dk-btn dk-btn-primary m-press" disabled={!draft.trim() || count > limit || busy !== null}
                                onClick={() => void act("save", () => editCandidate(requestId, candidate.id, draft))}>
                                <Swap k={busy ?? "idle"}>{busy === "save" ? "Saving…" : "Save"}</Swap>
                            </button>
                            <button type="button" className="dk-btn dk-btn-text m-press" onClick={() => { setEditing(false); setFailure(null); setDraft(candidate.content); }}>Cancel</button>
                        </>
                    ) : confirmDiscard ? (
                        <>
                            <button type="button" className="dk-btn dk-btn-danger m-press" disabled={busy !== null} onClick={() => void act("discard", () => discardCandidate(requestId, candidate.id))}>
                                <Swap k={busy ?? "idle"}>{busy === "discard" ? "Setting aside…" : "Set aside for good"}</Swap>
                            </button>
                            <button type="button" className="dk-btn dk-btn-text m-press" onClick={() => setConfirmDiscard(false)}>Keep it</button>
                            <span className="dk-mute">It can’t be signed afterwards.</span>
                        </>
                    ) : (
                        <>
                            <button type="button" className="dk-btn dk-btn-primary m-press" disabled={busy !== null} onClick={() => void act("sign", () => selectCandidate(requestId, candidate.id))}>
                                <Ico icon={SignatureIcon} /><Swap k={busy ?? "idle"}>{busy === "sign" ? "Signing…" : "Sign off"}</Swap>
                            </button>
                            <button type="button" className="dk-btn dk-btn-quiet m-press" onClick={() => { setDraft(candidate.content); setEditing(true); }}><Ico icon={PencilEdit01Icon} />Edit</button>
                            <button type="button" className="dk-btn dk-btn-text m-press" onClick={() => setConfirmDiscard(true)}><Ico icon={ArchiveArrowDownIcon} />Set aside</button>
                        </>
                    )}
                </div>
                {/* Beside the button that caused it: the top of the page can be far out of view. */}
                {failure && <p role="alert" className="dk-alert">{failure}</p>}
            </div>
            <ol className="dk-notes" aria-label="Sources">
                {candidate.evidence.map((reference, i) => (
                    <li key={`${reference.changeSetId}-${i}`}>
                        <span className="dk-num">{i + 1}</span>
                        <span>
                            {reference.claim}
                            {reference.quote && <Quote text={reference.quote} />}
                            {/* The moment it came from, as you'd say it; context moments are marked as such. */}
                            <span className="dk-note-from">
                                <span title={names.get(reference.changeSetId)?.headline}>{names.has(reference.changeSetId) ? momentLabel(names.get(reference.changeSetId)!, today) : "Earlier work"}</span>
                                {roles.get(reference.changeSetId) === "SUPPORTING" && <span>For context</span>}
                            </span>
                        </span>
                    </li>
                ))}
                {candidate.evidence.length === 0 && <li className="dk-mute">No sources were returned for this proof.</li>}
            </ol>
        </article>
    );
}

function FormatSection({ type, request, roles, names, today, run }: { type: ArtifactType; request: ArtifactRequestDetail; roles: Map<string, ChangeSetRole>; names: Map<string, NamedMoment>; today: string; run: ProofProps["run"] }) {
    const [showSetAside, setShowSetAside] = useState(false);
    const [showOthers, setShowOthers] = useState(false);
    const candidates = request.candidates.filter(candidate => candidate.type === type);
    const artifact = request.artifacts.find(item => item.type === type);
    const done = terminal(request.status);
    // This format is still being tried: the other one may already have proofs to sign.
    const waiting = candidates.length === 0 && (!done || isRetrying(request));
    const { proofs, setAside, others } = arrangeProofs(candidates, { approved: Boolean(artifact), showSetAside, showOthers });
    const signedShown = proofs.some(proof => proof.candidate.status === "SELECTED");

    const summary = !done ? "Drafting…"
        : artifact ? "Signed off"
        : waiting ? "Trying again…"
        : candidates.length === 0 ? "No proofs returned"
        : `${candidates.length - setAside} ${candidates.length - setAside === 1 ? "proof" : "proofs"} · sign one`;

    return (
        <section aria-label={typeName[type]}>
            <h2 className="dk-h3"><span>{typeName[type]}</span><span className="dk-mute">{summary}</span></h2>
            {waiting && <div className="dk-galley" aria-hidden="true"><i className="m-line" /><i className="m-line" /><i className="m-line" /></div>}

            {artifact && !signedShown && (
                <article className="dk-proof m-rise" data-signed aria-label="Signed proof">
                    <span className="dk-proof-n" aria-hidden="true">✓</span>
                    <div><p className="dk-proof-text">{artifact.content}</p><div className="dk-actions"><span className="dk-stamp">Signed off</span></div></div>
                </article>
            )}

            <div className="dk-proofs">
                {proofs.map((proof, index) => (
                    <div key={proof.candidate.id} className="m-collapse m-rise" data-hidden={proof.hidden || undefined} inert={proof.hidden} style={{ "--d": `${STAGGER[index] ?? 120}ms` } as CSSProperties}>
                        <div>
                            <Proof candidate={proof.candidate} number={proof.number} requestId={request.id} roles={roles} names={names} today={today} run={run} artifact={artifact}
                                actionable={done && !artifact && proof.candidate.status === "READY"} />
                        </div>
                    </div>
                ))}
            </div>

            {(others > 0 || setAside > 0) && (
                <div className="dk-actions dk-tucked">
                    {others > 0 && <button type="button" className="dk-btn dk-btn-text m-press" aria-expanded={showOthers} onClick={() => setShowOthers(value => !value)}>{showOthers ? "Hide" : "Show"} {others} unsigned</button>}
                    {setAside > 0 && <button type="button" className="dk-btn dk-btn-text m-press" aria-expanded={showSetAside} onClick={() => setShowSetAside(value => !value)}>{showSetAside ? "Hide" : "Show"} {setAside} set aside</button>}
                </div>
            )}
        </section>
    );
}

export default function ProofsPage() {
    const params = useParams<{ id: string }>();
    const router = useRouter();
    const requestId = params.id;
    const [user, setUser] = useState<CurrentUser | null>(null);
    const [repositories, setRepositories] = useState<AuthorizedRepository[]>([]);
    const [request, setRequest] = useState<ArtifactRequestDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    /** What went wrong, in words; null when the answer is to sign in again. */
    const explain = useCallback((reason: unknown, fallback: string): string | null => {
        if (reason instanceof AuthenticationRequiredError || (reason instanceof ApiClientError && reason.status === 401)) {
            router.replace("/");
            return null;
        }
        return reason instanceof Error ? reason.message : fallback;
    }, [router]);
    const handleFailure = useCallback((reason: unknown, fallback: string) => {
        const message = explain(reason, fallback);
        if (message) setError(message);
    }, [explain]);

    const refresh = useCallback(async () => {
        try {
            const detail = await getArtifactRequest(requestId);
            setRequest(detail);
            return detail;
        } catch (reason) {
            handleFailure(reason, "The request could not be loaded.");
            return null;
        }
    }, [requestId, handleFailure]);

    useEffect(() => {
        let active = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const poll = async () => {
            const detail = await refresh();
            if (!active) return;
            const retrying = detail !== null && isRetrying(detail);
            if (!detail || retrying || !terminal(detail.status)) timer = setTimeout(() => { void poll(); }, retrying ? RETRY_POLL_MS : POLL_MS);
        };
        (async () => {
            try {
                const workspace = await initializeWorkspace();
                if (!active) return;
                setUser(workspace.user);
                setRepositories(workspace.repositories);
            } catch (reason) {
                if (active) handleFailure(reason, "The workspace could not be loaded.");
            }
            await poll();
            if (active) setLoading(false);
        })();
        return () => { active = false; clearTimeout(timer); };
    }, [refresh, handleFailure]);

    const run = useCallback(async (operation: () => Promise<unknown>) => {
        setError(null);
        try {
            await operation();
            await refresh();
            return null;
        } catch (reason) {
            return explain(reason, "That action could not be completed.");
        }
    }, [refresh, explain]);

    const [today] = useState(() => localDate(new Date(), browserTimeZone()));
    const [showAllFrom, setShowAllFrom] = useState(false);

    // Name the moments: the request returns ids only, so look them up in the activity of the 31 days up to it.
    // If that call fails the page still works; notes then read "Earlier work".
    const [names, setNames] = useState<Map<string, NamedMoment>>(new Map());
    // Plain values as dependencies: polling refreshes the request object but not its moments, so look up once.
    const repositoryOfRequest = request?.repositoryId;
    const createdAt = request?.createdAt;
    const hasMoments = Boolean(request?.changeSets.length);
    useEffect(() => {
        if (!repositoryOfRequest || !createdAt || !hasMoments) return;
        let active = true;
        const timeZone = browserTimeZone();
        getRepositoryActivity(repositoryOfRequest, { ...lookupWindow(createdAt, timeZone), timeZone })
            .then(activity => {
                if (!active) return;
                const found = new Map<string, NamedMoment>();
                for (const day of activity.days) for (const moment of day.moments) found.set(moment.changeSetId, { headline: moment.headline, date: day.date, routine: moment.routine });
                setNames(found);
            })
            .catch(() => { /* names are a nicety */ });
        return () => { active = false; };
    }, [repositoryOfRequest, createdAt, hasMoments]);

    const roles = useMemo(() => new Map((request?.changeSets ?? []).map(item => [item.id, item.role])), [request?.changeSets]);
    const repository = repositories.find(item => item.id === request?.repositoryId);
    const retrying = request ? isRetrying(request) : false;
    const phase = request ? requestPhase(request.status, request.artifacts.length, request.artifactTypes.length, retrying) : null;
    // Failed and not coming back. Proofs of another format may still be here to sign.
    const stopped = request?.status === "FAILED" && !retrying;
    const targets = (request?.changeSets ?? []).filter(item => item.role === "TARGET").map(item => names.get(item.id));
    const context = (request?.changeSets ?? []).filter(item => item.role === "SUPPORTING").length;
    const heading = request ? requestHeading(request.scope, request.scope?.type === "CHANGE_SETS" ? request.scope.changeSetIds.map(id => names.get(id)) : targets) : { title: "Proofs", more: 0 };
    const changeSetCount = request?.changeSets.length ?? 0;
    const momentsRead = changeSetCount - context;
    const pickedIds = request?.scope?.type === "CHANGE_SETS" ? request.scope.changeSetIds : [];
    const fromCapped = pickedIds.length > FROM_CAP + 1 && !showAllFrom;
    const readFrom = `${momentCount(momentsRead)}${context ? `, ${context} more for context` : ""}`;

    return (
        <AppShell user={user} repositories={repositories} current="proofs" currentRequestId={requestId} currentRequestStatus={phase ?? undefined}
            crumbs={<><Link href="/dashboard" className="m-press">Compose</Link><span aria-hidden="true">/</span><b title={heading.title}>{repository ? `${repository.name} · ${heading.title}` : heading.title}</b></>}
            end={phase ? <><span className="dk-dot" data-tone={phaseTone[phase]} /><Swap k={`${phase}:${request?.artifacts.length ?? 0}`}>{statusLabel(phase, request?.artifacts.length ?? 0, request?.artifactTypes.length ?? 0)}</Swap></> : undefined}>
            {loading && !request && <p className="dk-loading" role="status">Loading the proofs…</p>}

            {!loading && !request && (
                <section className="dk-empty m-fade" role="alert">
                    <p className="dk-kicker">Request unavailable</p>
                    <h1 className="dk-h2">We couldn’t load these proofs.</h1>
                    <p className="dk-standfirst">{error ?? "The request may have been removed, or you may not have access to it."}</p>
                    <button type="button" className="dk-btn dk-btn-quiet dk-btn-lg m-press" style={{ marginTop: 24 }} onClick={() => void refresh()}>Try again</button>
                </section>
            )}

            {request && phase && (
                <div className="dk-doc">
                    <p className="dk-kicker">{repository ? `${repository.owner}/${repository.name}` : "Repository"}</p>
                    <h1 className="dk-h2" data-long={heading.title.length > LONG_HEADING || undefined}>{heading.title}{heading.more > 0 && <span className="dk-h2-more"> and {heading.more} more</span>}</h1>
                    <dl className="dk-props">
                        {request.scope?.type === "CHANGE_SETS" ? (
                            <><dt>From</dt><dd>
                                <ul className="dk-from">
                                    {pickedIds.slice(0, fromCapped ? FROM_CAP : undefined).map(id => (
                                        <li key={id}>{names.has(id) ? momentLabel(names.get(id)!, today) : "Earlier work"}</li>
                                    ))}
                                </ul>
                                {pickedIds.length > FROM_CAP + 1 && <button type="button" className="dk-more" aria-expanded={showAllFrom} onClick={() => setShowAllFrom(value => !value)}>{fromCapped ? `Show all ${pickedIds.length}` : "Show fewer"}</button>}
                            </dd></>
                        ) : (
                            <><dt>Range</dt><dd>{scopePhrase(request.scope)}</dd></>
                        )}
                        <dt>Formats</dt><dd>{request.artifactTypes.map(type => typeName[type]).join(", ")}</dd>
                        <dt>Note</dt><dd>{request.instructions || "—"}</dd>
                        <dt>Started</dt><dd>{new Date(request.createdAt).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</dd>
                    </dl>

                    <section className="dk-agent" aria-live="polite" aria-label="Progress">
                        {phase === "QUEUED" && <Shimmer text="Queued — drafting starts in a moment" />}
                        {phase === "DRAFTING" && <Shimmer text={`Reading ${readFrom} and setting proofs`} />}
                        {phase === "RETRYING" && <Shimmer text="Trying again. This can take a few minutes, and you can leave this page" />}
                        {/* Stopped for good: say why, and start a new request from the same selection (never this one again). */}
                        {stopped && <>
                            <span className="dk-agent-failure">{failureMessage(request.failureReason)}</span>
                            <Link href={`/dashboard?retry=${encodeURIComponent(request.id)}`} className="dk-btn dk-btn-quiet m-press">Try again</Link>
                        </>}
                        {!stopped && (phase === "READY" || phase === "SIGNED") && (
                            <span>Drafted from {readFrom}. Every claim cites its source.</span>
                        )}
                        {(retrying || !terminal(request.status)) && <span className="dk-mono">Updates automatically</span>}
                    </section>

                    {error && <p role="alert" className="dk-alert">{error}</p>}

                    {request.artifactTypes.map(type => <FormatSection key={type} type={type} request={request} roles={roles} names={names} today={today} run={run} />)}
                </div>
            )}
        </AppShell>
    );
}
