"use client";

// Renders a real page with its API calls answered by a chosen dataset. The choice lives in ?data= so a reload keeps it.
import { useEffect, useState, type ReactNode } from "react";
import { importWindowEnd, rememberInstall } from "@/lib/recentImport";
import { answer, justConnected, type Dataset } from "./fixtures";

const track = { position: "fixed", bottom: 12, left: "50%", zIndex: 1000, display: "flex", maxWidth: "calc(100vw - 16px)", overflowX: "auto", padding: 3, borderRadius: 999, background: "#dcdcdc", transform: "translateX(-50%)", font: "12px system-ui, sans-serif" } as const;

export function Stage({ states, children }: { states: ReadonlyArray<readonly [string, string]>; children: ReactNode }) {
    const [data, setData] = useState<Dataset | null>(null);
    useEffect(() => {
        const asked = new URLSearchParams(window.location.search).get("data");
        const chosen = states.find(([id]) => id === asked)?.[0] ?? states[0]![0];
        const real = window.fetch;
        window.fetch = async (input, init) => {
            const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
            return url.pathname.startsWith("/api/") ? answer(chosen, (init?.method ?? "GET").toUpperCase(), url) : real(input, init);
        };
        window.sessionStorage.removeItem("creatifact:installing");
        if (justConnected(chosen)) {
            // "Connected, no work" came back five minutes ago, so the page has stopped looking.
            const back = Date.now() - (chosen === "importing-quiet" ? 5 * 60_000 : 0);
            rememberInstall(window.sessionStorage, "u", back);
            importWindowEnd(window.sessionStorage, "u", true, back);
        }
        setData(chosen);
        return () => { window.fetch = real; };
    }, [states]);
    if (data === null) return null;
    return (
        <>
            {children}
            <nav data-worst-case-toggle aria-label="Dataset" style={track}>
                {states.map(([id, label]) => (
                    <a key={id} href={`?data=${id}`} aria-current={id === data || undefined}
                        style={{ padding: "5px 11px", borderRadius: 999, color: "#222", textDecoration: "none", whiteSpace: "nowrap", background: id === data ? "#fff" : "transparent" }}>{label}</a>
                ))}
            </nav>
        </>
    );
}
