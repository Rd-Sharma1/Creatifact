"use client";

// The landing page's parts: the nav and footer, and the faux product pieces its sections show. Every product fact here is true of the code:
// one or two drafts per format (OpenRouterCandidateGenerator), quotes of at least 12 characters
// found word for word in the change set (CandidateValidator), a second evidence review, a
// secrets check, X ≤ 280 and LinkedIn ≤ 3,000 characters, and nothing posts on its own.

import type { CSSProperties, ReactNode } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { GithubIcon, Login01Icon } from "@hugeicons/core-free-icons";
import { apiUrl } from "@/lib/api";
import { Swap } from "@/components/stageshow/motion/Swap";

export const signInHref = () => apiUrl("/api/auth/github");

/* ---------- The story every variant tells: one real-looking change and the post it became ---------- */

/** The two pieces of work the post is about. The code panel and the evidence notes both credit them, so they can't disagree. */
const work = { renew: "Tue · Renew sessions in middleware", checks: "Wed · Remove four route-level session checks" };

export type DiffLine = { kind: "file"; text: string; from: string } | { kind: "add" | "del" | "ctx"; n: number; text: string; quote?: { note: number; text: string } };

export const diff: DiffLine[] = [
    { kind: "file", text: "src/middleware.ts", from: work.renew },
    { kind: "add", n: 12, text: "export function middleware(request: NextRequest) {", quote: { note: 2, text: "export function middleware(request: NextRequest)" } },
    { kind: "add", n: 13, text: "  return renewSessionIfExpiringWithin(5 * MINUTE)(request)", quote: { note: 1, text: "renewSessionIfExpiringWithin(5 * MINUTE)" } },
    { kind: "add", n: 14, text: "}" },
    { kind: "file", text: "src/app/billing/route.ts", from: work.checks },
    { kind: "ctx", n: 40, text: "export async function GET(request: Request) {" },
    { kind: "del", n: 41, text: "  if (session.expired) await renew(session)", quote: { note: 3, text: "if (session.expired) await renew(session)" } },
    { kind: "ctx", n: 42, text: "  const invoices = await listInvoices(session.userId)" },
];

/** The X draft, split where its footnotes fall. */
export const post: Array<{ text: string; note?: number }> = [
    { text: "Users were getting signed out mid-session because the cookie was only renewed after it expired." },
    { text: " Renewal now runs five minutes early,", note: 1 },
    { text: " once, in middleware,", note: 2 },
    { text: " and four copies of the same route check are gone.", note: 3 },
];
export const postText = post.map(part => part.text).join("");
export const postLength = Array.from(postText).length;

export const notes = [
    { n: 1, claim: "Renews five minutes before expiry", quote: "renewSessionIfExpiringWithin(5 * MINUTE)", from: work.renew },
    { n: 2, claim: "Handled once, in middleware", quote: "export function middleware(request: NextRequest)", from: work.renew },
    { n: 3, claim: "Route-level checks removed", quote: "if (session.expired) await renew(session)", from: work.checks },
];

/* ---------- Page chrome ---------- */

/** A Hugeicons glyph (free Stroke Rounded), decorative: the words beside it carry the meaning. */
export function Ico({ icon, size = 18 }: { icon: IconSvgElement; size?: number }) {
    return <HugeiconsIcon icon={icon} size={size} className="dm-ico" aria-hidden="true" />;
}

/** "Connect GitHub", swapping to "Opening GitHub…" on every button that started sign-in (a 150ms text swap). */
export function ConnectLabel({ starting }: { starting: boolean }) {
    return <Swap id={starting ? "opening" : "idle"} duration={150}>{starting ? "Opening GitHub…" : "Connect GitHub"}</Swap>;
}

export function Nav({ links, onSignIn, authStarting }: { links: Array<[string, string]>; onSignIn: () => void; authStarting: boolean }) {
    return (
        <header className="lp-nav">
            <a href="#top" className="dk-logo m-press" aria-label="Creatifact home"><span className="dk-mark" aria-hidden="true" />creatifact</a>
            <nav className="lp-nav-links" aria-label="Page">
                {links.map(([href, label]) => <a key={href} href={href} className="lp-link">{label}</a>)}
            </nav>
            <div className="lp-nav-end">
                <a href={signInHref()} className="lp-link lp-signin" onClick={onSignIn}><Ico icon={Login01Icon} size={16} />Sign in</a>
                <a href={signInHref()} className="dk-btn dk-btn-primary m-press" onClick={onSignIn}><Ico icon={GithubIcon} size={16} /><ConnectLabel starting={authStarting} /></a>
            </div>
        </header>
    );
}

export function Footer() {
    return (
        <footer className="lp-foot">
            <span className="dk-logo"><span className="dk-mark" aria-hidden="true" />creatifact</span>
            <span>X and LinkedIn drafts from your GitHub history. Nothing posts without you.</span>
            <a href={signInHref()} className="lp-link">Sign in</a>
        </footer>
    );
}

export function Enter({ children, delay = 0, as: Tag = "div", className }: { children: ReactNode; delay?: number; as?: "div" | "p" | "h1" | "h2"; className?: string }) {
    return <Tag className={["m-rise", className].filter(Boolean).join(" ")} style={{ "--d": `${delay}ms` } as CSSProperties}>{children}</Tag>;
}

/* ---------- Faux product parts (presentational; the demos animate them) ---------- */

export function Sup({ n, active, onHover }: { n: number; active?: boolean; onHover?: (n: number | null) => void }) {
    return (
        <sup className="lp-sup" data-active={active || undefined} data-note={n} data-target={`fn-${n}`}
            onPointerEnter={onHover ? () => onHover(n) : undefined} onPointerLeave={onHover ? () => onHover(null) : undefined}>{n}</sup>
    );
}

export function PostText({ active, onHover, upTo }: { active?: number | null; onHover?: (n: number | null) => void; upTo?: number }) {
    const parts = upTo === undefined ? post : post.slice(0, upTo);
    return <>{parts.map((part, i) => <span key={i}>{part.text}{part.note && <Sup n={part.note} active={active === part.note} onHover={onHover} />}</span>)}</>;
}

export function DiffView({ active, onHover, compact }: { active?: number | null; onHover?: (n: number | null) => void; compact?: boolean }) {
    return (
        <div className="lp-diff" data-compact={compact || undefined}>
            {diff.map((line, i) => line.kind === "file"
                ? <div key={i} className="lp-diff-file"><span>{line.text}</span><span className="lp-diff-from">{line.from}</span></div>
                : (
                    <div key={i} className="lp-diff-line" data-kind={line.kind} data-target={line.quote ? `line-${line.quote.note}` : undefined}>
                        <span className="lp-diff-n">{line.n}</span>
                        <span className="lp-diff-sign">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</span>
                        <code>{line.quote ? <Quoted line={line.text} quote={line.quote} active={active === line.quote.note} onHover={onHover} /> : line.text}</code>
                    </div>
                ))}
        </div>
    );
}

function Quoted({ line, quote, active, onHover }: { line: string; quote: { note: number; text: string }; active?: boolean; onHover?: (n: number | null) => void }) {
    const at = line.indexOf(quote.text);
    return (
        <>
            {line.slice(0, at)}
            <mark className="lp-quote" data-note={quote.note} data-target={`q-${quote.note}`} data-active={active || undefined}
                onPointerEnter={onHover ? () => onHover(quote.note) : undefined} onPointerLeave={onHover ? () => onHover(null) : undefined}>{quote.text}</mark>
            {line.slice(at + quote.text.length)}
        </>
    );
}

export function MarginNotes({ count = notes.length, active }: { count?: number; active?: number | null }) {
    return (
        <ol className="lp-notes">
            {notes.slice(0, count).map(note => (
                <li key={note.n} data-active={active === note.n || undefined}>
                    <span className="lp-num">{note.n}</span>
                    <span><span className="lp-note-claim">{note.claim}</span><q>{note.quote}</q><span className="lp-note-from">{note.from}</span></span>
                </li>
            ))}
        </ol>
    );
}

export function Stamp() {
    return <span className="lp-stamp">Signed off</span>;
}
