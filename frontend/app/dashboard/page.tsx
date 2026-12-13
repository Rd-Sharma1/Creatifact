"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
    ApiClientError,
    AuthenticationRequiredError,
    apiUrl,
    createArtifactRequest,
    type ArtifactRequestScope,
    type ArtifactType,
    type AuthorizedRepository,
    type CurrentUser,
} from "@/lib/api";
import { initializeWorkspace } from "@/lib/workspaceInitialization";
import { greeting, roman, scopePhrase } from "@/lib/presentation";
import { AppShell } from "@/components/desk/AppShell";
import { Swap } from "@/components/desk/motion";

type PageState = "loading" | "ready" | "error";
type ScopeChoice = ArtifactRequestScope["type"];

const scopeChoices: Array<{ value: ScopeChoice; label: string }> = [
    { value: "LATEST", label: "your latest push" },
    { value: "TODAY", label: "today" },
    { value: "YESTERDAY", label: "yesterday" },
    { value: "THIS_WEEK", label: "this week" },
    { value: "LAST_WEEK", label: "last week" },
    { value: "DATE_RANGE", label: "a date range" },
];

const steps = [
    ["Reads the change sets", "Every push in that range, with its commits and diffs."],
    ["Sets three proofs", "Per format, each claim footnoted to the change it came from."],
    ["Waits for you", "Edit, set aside or sign one off. Nothing posts on its own."],
] as const;

function todayInputValue(): string {
    const date = new Date();
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function scopePayload(scope: ScopeChoice, from: string, to: string): ArtifactRequestScope {
    return scope === "DATE_RANGE" ? { type: scope, from, to } : { type: scope };
}

export default function ComposePage() {
    const router = useRouter();
    const [state, setState] = useState<PageState>("loading");
    const [user, setUser] = useState<CurrentUser | null>(null);
    const [repositories, setRepositories] = useState<AuthorizedRepository[]>([]);
    const [repositoryId, setRepositoryId] = useState("");
    const [artifactTypes, setArtifactTypes] = useState<ArtifactType[]>(["X_POST"]);
    const [scope, setScope] = useState<ScopeChoice>("LATEST");
    const [from, setFrom] = useState(todayInputValue);
    const [to, setTo] = useState(todayInputValue);
    const [instructions, setInstructions] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [now] = useState(() => new Date());

    const loadWorkspace = useCallback(async () => {
        setState("loading");
        setError(null);
        try {
            const workspace = await initializeWorkspace();
            setUser(workspace.user);
            setRepositories(workspace.repositories);
            setRepositoryId(current => current || workspace.repositories[0]?.id || "");
            setState("ready");
        } catch (reason) {
            if (reason instanceof AuthenticationRequiredError || (reason instanceof ApiClientError && reason.status === 401)) {
                router.replace("/");
                return;
            }
            setError(reason instanceof Error ? reason.message : "The workspace could not be loaded.");
            setState("error");
        }
    }, [router]);

    useEffect(() => { void loadWorkspace(); }, [loadWorkspace]);

    const repository = useMemo(() => repositories.find(item => item.id === repositoryId), [repositories, repositoryId]);
    const rangeValid = scope !== "DATE_RANGE" || (Boolean(from) && Boolean(to) && from <= to);
    const scopeLabel = scope === "DATE_RANGE"
        ? (rangeValid ? scopePhrase({ type: "DATE_RANGE", from, to }) : "these dates")
        : scopeChoices.find(choice => choice.value === scope)!.label;
    const ready = Boolean(repository) && artifactTypes.length > 0 && rangeValid;

    function toggleType(type: ArtifactType) {
        setArtifactTypes(current => current.includes(type) ? current.filter(item => item !== type) : [...current, type]);
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!ready) {
            if (!rangeValid) setError("Choose a valid date range. The end date must be on or after the start date.");
            return;
        }
        setSubmitting(true);
        setError(null);
        try {
            const created = await createArtifactRequest({
                repositoryId,
                artifactTypes,
                scope: scopePayload(scope, from, to),
                instructions: instructions.trim() || undefined,
            });
            router.push(`/dashboard/requests/${encodeURIComponent(created.id)}`);
        } catch (reason) {
            if (reason instanceof AuthenticationRequiredError) {
                router.replace("/");
                return;
            }
            if (reason instanceof ApiClientError && reason.code === "EMPTY_SCOPE") {
                const name = repository?.name ?? "this repository";
                setError(scope === "LATEST"
                    ? `Creatifact hasn’t seen a push to ${name} yet. Push to it, or pick another repository.`
                    : `Nothing was pushed to ${name} ${scope === "DATE_RANGE" ? `during ${scopeLabel}` : scopeLabel}. Try a wider range or another repository.`);
            } else {
                setError(reason instanceof Error ? reason.message : "The request could not be created.");
            }
            setSubmitting(false);
        }
    }

    return (
        <AppShell user={user} repositories={repositories} current="compose" selectedRepositoryId={repositoryId} onSelectRepository={setRepositoryId}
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
                    <form action={apiUrl("/api/auth/github/install")} method="post" style={{ marginTop: 24 }}>
                        <button type="submit" className="dk-btn dk-btn-primary dk-btn-lg m-press">Install the GitHub App</button>
                    </form>
                </section>
            )}

            {state === "ready" && user && repository && (
                <div className="dk-week m-fade">
                    <div>
                        <p className="dk-kicker">{now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
                        <h1 className="dk-h2">{greeting(now.getHours())}, {user.githubName}.</h1>
                        <p className="dk-standfirst">Say what you want to share. Creatifact reads the change sets in that range and drafts proofs you can sign.</p>

                        <form className="dk-compose" onSubmit={submit} aria-label="New request">
                            <p className="dk-kicker">Compose</p>
                            <p className="dk-sentence">
                                Write{" "}
                                <button type="button" className="dk-slot" aria-pressed={artifactTypes.includes("X_POST")} onClick={() => toggleType("X_POST")}>an X post</button>
                                {" "}and{" "}
                                <button type="button" className="dk-slot" aria-pressed={artifactTypes.includes("LINKEDIN_POST")} onClick={() => toggleType("LINKEDIN_POST")}>a LinkedIn post</button>
                                {" "}about{" "}
                                <span className="dk-pick">
                                    {scopeLabel}
                                    <select aria-label="Time range" value={scope} onChange={event => setScope(event.target.value as ScopeChoice)}>
                                        {scopeChoices.map(choice => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
                                    </select>
                                </span>
                                {" "}in{" "}
                                <span className="dk-pick">
                                    {repository.name}
                                    <select aria-label="Repository" value={repositoryId} onChange={event => setRepositoryId(event.target.value)}>
                                        {repositories.map(item => <option key={item.id} value={item.id}>{item.owner}/{item.name}</option>)}
                                    </select>
                                </span>.
                            </p>

                            {scope === "DATE_RANGE" && (
                                <div className="dk-range">
                                    <label>From<input className="dk-field" type="date" required value={from} max={to || undefined} onChange={event => setFrom(event.target.value)} /></label>
                                    <label>To<input className="dk-field" type="date" required value={to} min={from || undefined} onChange={event => setTo(event.target.value)} /></label>
                                </div>
                            )}

                            <textarea className="dk-note" rows={3} value={instructions} onChange={event => setInstructions(event.target.value)}
                                placeholder="Anything to emphasise? For example: the authentication trade-off. (optional)" aria-label="Note for the drafts" />

                            {error && <p role="alert" className="dk-alert">{error}</p>}

                            <div className="dk-compose-foot">
                                <button type="submit" className="dk-btn dk-btn-primary dk-btn-lg m-press" disabled={!ready || submitting}>
                                    <Swap k={submitting ? "busy" : "idle"}>{submitting ? "Starting the draft…" : "Draft the proofs"}</Swap>
                                </button>
                                <p className="dk-fine">{artifactTypes.length === 0 ? "Pick at least one format." : "Nothing posts until you sign off."}</p>
                            </div>
                        </form>
                    </div>

                    <aside className="dk-aside" aria-label="What happens next">
                        <p className="dk-kicker">What happens next</p>
                        <ol className="dk-steps">
                            {steps.map(([title, body], index) => (
                                <li key={title}><span className="dk-roman">{roman(index + 1)}.</span><div><b>{title}</b><p>{body}</p></div></li>
                            ))}
                        </ol>
                    </aside>
                </div>
            )}
        </AppShell>
    );
}
