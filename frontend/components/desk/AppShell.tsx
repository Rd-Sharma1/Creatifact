"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { logout, type AuthorizedRepository, type CurrentUser } from "@/lib/api";
import { groupByOwner } from "@/lib/presentation";

type AppShellProps = {
    user: CurrentUser | null;
    repositories: AuthorizedRepository[];
    current: "compose" | "proofs";
    /** On the compose page repositories are choices; elsewhere they are a plain list. */
    selectedRepositoryId?: string;
    onSelectRepository?: (repositoryId: string) => void;
    crumbs: ReactNode;
    end?: ReactNode;
    children: ReactNode;
};

export function AppShell({ user, repositories, current, selectedRepositoryId, onSelectRepository, crumbs, end, children }: AppShellProps) {
    const router = useRouter();
    const [signingOut, setSigningOut] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const groups = groupByOwner(repositories);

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
            <aside className="dk-side" aria-label="Sidebar">
                <Link href="/dashboard" className="dk-logo m-press"><span className="dk-mark" aria-hidden="true" />creatifact</Link>
                <Link href="/dashboard" className="dk-btn dk-btn-quiet dk-new m-press">
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
                    New draft
                </Link>
                <nav aria-label="Workspace">
                    <Link href="/dashboard" className="dk-side-item m-press" aria-current={current === "compose" ? "page" : undefined}>Compose</Link>
                    {current === "proofs" && <span className="dk-side-item dk-static" aria-current="page">Proofs</span>}
                </nav>

                <p className="dk-side-label" id="repositories-label">
                    Repositories
                    {groups.length === 1 && <span className="dk-side-owner-label">{groups[0].owner}</span>}
                </p>
                {/* Owners head their own group, so names read without a repeated "owner/" prefix. */}
                <div className="dk-side-repos" role={onSelectRepository ? "radiogroup" : undefined} aria-labelledby="repositories-label">
                    {groups.map(group => (
                        <div key={group.owner} role="group" aria-label={group.owner}>
                            {groups.length > 1 && <p className="dk-side-group">{group.owner}</p>}
                            {group.repositories.map(repository => onSelectRepository ? (
                                <button key={repository.id} type="button" role="radio" aria-checked={repository.id === selectedRepositoryId}
                                    className="dk-side-item m-press" title={`${repository.owner}/${repository.name}`} onClick={() => onSelectRepository(repository.id)}>
                                    <span className="dk-truncate">{repository.name}</span>
                                </button>
                            ) : (
                                <div key={repository.id} className="dk-side-item dk-static" title={`${repository.owner}/${repository.name}`}>
                                    <span className="dk-truncate">{repository.name}</span>
                                </div>
                            ))}
                        </div>
                    ))}
                    {repositories.length === 0 && <p className="dk-side-item dk-static dk-mute">None connected yet</p>}
                </div>

                {user && (
                    <div className="dk-me">
                        <span className="dk-face" aria-hidden="true">{user.githubName.slice(0, 2)}</span>
                        <span className="dk-truncate">@{user.githubName}</span>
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
                        {/* The sidebar is hidden on narrow screens; keep sign-out reachable there. */}
                        {user && <button type="button" className="dk-btn dk-btn-text dk-bar-signout m-press" onClick={() => void signOut()} disabled={signingOut}>{signingOut ? "Signing out…" : "Sign out"}</button>}
                    </div>
                    {children}
                </div>
            </div>
        </div>
    );
}
