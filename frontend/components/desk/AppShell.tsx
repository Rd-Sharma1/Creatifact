"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { HugeiconsIcon } from "@hugeicons/react";
import { Add01Icon, ArrowDown01Icon, Linkedin01Icon, NewTwitterIcon } from "@hugeicons/core-free-icons";
import { getActivitySummary, listArtifactRequests, logout, type ActivitySummary, type ArtifactRequestHistoryItem, type AuthorizedRepository, type CurrentUser } from "@/lib/api";
import { browserTimeZone, formatCount, groupByOwner, historyStatus, historyTitle, localDate, typeName, week, type RequestPhase } from "@/lib/presentation";

/**
 * This week's commit counts per repository and the most recent requests. The sidebar is secondary: when either
 * call fails it simply goes without, and the page keeps working.
 */
function useSidebarData(refreshKey?: unknown) {
    const [counts, setCounts] = useState<Map<string, ActivitySummary["repositories"][number]>>(new Map());
    const [recent, setRecent] = useState<ArtifactRequestHistoryItem[]>([]);
    useEffect(() => {
        let active = true;
        const timeZone = browserTimeZone();
        const { from, to } = week("THIS_WEEK", localDate(new Date(), timeZone));
        getActivitySummary({ from, to, timeZone })
            .then(summary => { if (active) setCounts(new Map(summary.repositories.map(row => [row.id, row]))); })
            .catch(() => { /* counts are optional */ });
        listArtifactRequests(8)
            .then(history => { if (active) setRecent(history.items); })
            .catch(() => { /* the list is optional */ });
        return () => { active = false; };
    }, [refreshKey]);
    return { counts, recent };
}

type AppShellProps = {
    user: CurrentUser | null;
    repositories: AuthorizedRepository[];
    current: "compose" | "proofs";
    /** On the compose page repositories are choices; elsewhere they are a plain list. */
    selectedRepositoryId?: string;
    onSelectRepository?: (repositoryId: string) => void;
    crumbs: ReactNode;
    end?: ReactNode;
    /** The request on screen, so its row in Recent reads as the current page. */
    currentRequestId?: string;
    /** Where it stands, so the sidebar reloads when a draft finishes or stops being retried, instead of showing old news. */
    currentRequestStatus?: RequestPhase;
    /** Change it to reload the sidebar's counts and Recent. */
    refreshKey?: string | number;
    children: ReactNode;
};

export function AppShell({ user, repositories, current, selectedRepositoryId, onSelectRepository, crumbs, end, currentRequestId, currentRequestStatus, refreshKey, children }: AppShellProps) {
    const router = useRouter();
    const [signingOut, setSigningOut] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const groups = groupByOwner(repositories);
    const { counts, recent } = useSidebarData(`${currentRequestId ?? ""}:${currentRequestStatus ?? ""}:${refreshKey ?? ""}`);
    const [now] = useState(() => new Date());
    // On narrow screens the sidebar is a popover under the bar, opened by the repository's name.
    const side = useRef<HTMLElement>(null);
    const closeMenu = () => { if (side.current?.matches(":popover-open")) side.current.hidePopover(); };
    const selected = repositories.find(repository => repository.id === selectedRepositoryId);

    async function signOut() {
        setSigningOut(true);
        setError(null);
        try {
            await logout();
            router.replace("/");
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : "Sign out failed.");
            setSigningOut(false);
        }
    }

    return (
        <div className="dk-shell">
            <aside ref={side} id="dk-side" popover="auto" className="dk-side" aria-label="Sidebar">
                <Link href="/dashboard" className="dk-logo m-press"><span className="dk-mark" aria-hidden="true" />creatifact</Link>
                <Link href="/dashboard" className="dk-btn dk-btn-quiet dk-new m-press">
                    <HugeiconsIcon icon={Add01Icon} size={14} aria-hidden="true" />
                    New draft
                </Link>
                <nav aria-label="Workspace">
                    <Link href="/dashboard" className="dk-side-item m-press" aria-current={current === "compose" ? "page" : undefined}>Compose</Link>
                    {current === "proofs" && <span className="dk-side-item dk-static" aria-current="page">Proofs</span>}
                </nav>

                {/* Repositories and Recent share one scroll, so a long repository list never pushes Recent away. */}
                <div className="dk-side-scroll">
                    <p className="dk-side-label" id="repositories-label">Repositories<span className="dk-side-hint">this week</span></p>
                    {/* Owners head their own group, so names read without a repeated "owner/" prefix. */}
                    <div className="dk-side-repos" role={onSelectRepository ? "radiogroup" : undefined} aria-labelledby="repositories-label">
                        {groups.map(group => (
                            <div key={group.owner} role="group" aria-label={group.owner}>
                                <p className="dk-side-group" title={group.owner}>{group.owner}</p>
                                {group.repositories.map(repository => {
                                    const count = counts.get(repository.id);
                                    const label = <>
                                        <span className="dk-truncate">{repository.name}</span>
                                        <span className="dk-side-count" title={count ? `${formatCount(count.commits)} ${count.commits === 1 ? "commit" : "commits"} this week` : undefined}>{count?.commits ? formatCount(count.commits) : "–"}</span>
                                    </>;
                                    return onSelectRepository ? (
                                        <button key={repository.id} type="button" role="radio" aria-checked={repository.id === selectedRepositoryId}
                                            className="dk-side-item dk-side-repo m-press" title={`${repository.owner}/${repository.name}`} onClick={() => { onSelectRepository(repository.id); closeMenu(); }}>{label}</button>
                                    ) : (
                                        <div key={repository.id} className="dk-side-item dk-side-repo dk-static" title={`${repository.owner}/${repository.name}`}>{label}</div>
                                    );
                                })}
                            </div>
                        ))}
                        {repositories.length === 0 && <p className="dk-side-item dk-static dk-mute">None connected yet</p>}
                    </div>

                    {recent.length > 0 && <>
                        {/* Requests are listed per repository, not per person, so this can include a teammate's. */}
                        <p className="dk-side-label">Recent in your repositories</p>
                        <ol className="dk-recent">
                            {recent.map(item => (
                                <li key={item.id}>
                                    <Link href={`/dashboard/requests/${encodeURIComponent(item.id)}`} className="dk-recent-item m-press" title={historyTitle(item)} onClick={closeMenu} aria-current={item.id === currentRequestId ? "page" : undefined}>
                                        <span className="dk-recent-text">
                                            {item.status === "PENDING" || item.status === "GENERATING"
                                                ? <span className="m-shimmer dk-recent-title" data-text={historyTitle(item)}>{historyTitle(item)}</span>
                                                : <span className="dk-recent-title" data-failed={item.status === "FAILED" || undefined}>{historyTitle(item)}</span>}
                                            <span className="dk-recent-meta">{item.repository.name} · {historyStatus(item, now)}</span>
                                        </span>
                                        {/* The formats asked for: ink once signed, faint until then. */}
                                        <span className="dk-recent-formats">
                                            {item.artifactTypes.map(type => {
                                                const signed = item.approvedTypes.includes(type);
                                                return (
                                                    <span key={type} className="dk-recent-format" data-signed={signed || undefined} title={`${typeName[type]}, ${signed ? "signed" : "not signed yet"}`}>
                                                        <HugeiconsIcon icon={type === "X_POST" ? NewTwitterIcon : Linkedin01Icon} size={12} aria-hidden="true" />
                                                    </span>
                                                );
                                            })}
                                        </span>
                                    </Link>
                                </li>
                            ))}
                        </ol>
                    </>}
                </div>

                {user && (
                    <div className="dk-me">
                        <span className="dk-face" aria-hidden="true">{user.githubName.slice(0, 2)}</span>
                        <span className="dk-truncate" title={`@${user.githubName}`}>@{user.githubName}</span>
                        <button type="button" className="dk-btn dk-btn-text m-press" onClick={() => void signOut()} disabled={signingOut}>{signingOut ? "Signing out…" : "Sign out"}</button>
                    </div>
                )}
                {error && <p role="alert" className="dk-alert">{error}</p>}
            </aside>
            <div className="dk-main">
                <div className="dk-sheet">
                    <div className="dk-bar">
                        <div className="dk-crumbs">{crumbs}</div>
                        {end && <div className="dk-bar-end">{end}</div>}
                        {/* Narrow screens only: repositories, Recent and sign-out live in the menu this opens. */}
                        <button type="button" className="dk-btn dk-btn-quiet dk-bar-menu m-press" data-named={selected ? true : undefined} popoverTarget="dk-side" aria-label={selected ? `Menu. Repository: ${selected.name}` : "Menu"}>
                            <span className="dk-truncate">{selected?.name ?? "Menu"}</span><HugeiconsIcon icon={ArrowDown01Icon} size={14} aria-hidden="true" />
                        </button>
                    </div>
                    {children}
                </div>
            </div>
        </div>
    );
}
