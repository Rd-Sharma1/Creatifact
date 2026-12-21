"use client";

// The landing page. A split hero, plain copy on the left and a walkthrough of the real flow on the right (pick work from
// the week, draft, read a cited draft, sign it off); then the two formats, how a citation reads, what Creatifact reads and never
// does, the questions people ask, and a close.
//
// Backgrounds are the taste skill's grounds, dealt by its pick.mjs and loaded unedited from public/taste/backgrounds.css:
// topglow under the nav, a field behind the citations, a tinted band at the close. Each band's ground melts into the page.

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, Calendar03Icon, CheckmarkCircle02Icon, File01Icon, GitCommitIcon, GithubIcon, Linkedin01Icon, LockKeyIcon, NewTwitterIcon, PauseIcon, PencilEdit01Icon, PlayIcon, QuoteDownIcon, Sent02Icon, StickyNote01Icon, UserCheck01Icon } from "@hugeicons/core-free-icons";
import { Stage } from "@/components/stageshow/stage";
import type { Act } from "@/components/stageshow/act";
import type { Rect } from "@/components/stageshow/measure";
import { Bar, Window } from "@/components/stageshow/window";
import { Swap } from "@/components/stageshow/motion/Swap";
import { useReducedMotion } from "@/components/stageshow/reduced-motion";
import { ConnectLabel, DiffView, Enter, Footer, Ico, MarginNotes, Nav, PostText, Stamp, Sup, notes, post, postLength, signInHref } from "./parts";
import { PRIVACY_LINE } from "@/lib/presentation";
import "./landing.css";

type View = "calendar" | "drafting" | "proof";
type S = { view: View; picked: string[]; parts: number; notes: number; signed: boolean };

/** The week the walkthrough picks from. The post is about two of these, so the story and the draft agree. */
const weekCards: Array<{ day: string; date: string; today?: boolean; cards: Array<{ id: string; title: string; meta: string }> }> = [
    { day: "Mon", date: "7 Dec", cards: [{ id: "limits", title: "Add rate limits to the public API", meta: "5 commits" }] },
    { day: "Tue", date: "8 Dec", cards: [{ id: "renew", title: "Renew sessions in middleware", meta: "4 commits" }] },
    { day: "Wed", date: "9 Dec", cards: [{ id: "checks", title: "Remove four route-level session checks", meta: "2 commits" }] },
    { day: "Thu", date: "10 Dec", cards: [] },
    { day: "Fri", date: "11 Dec", today: true, cards: [{ id: "retries", title: "Retry webhooks with backoff", meta: "6 commits" }] },
];
const cardById = new Map(weekCards.flatMap(day => day.cards.map(card => [card.id, { ...card, day: day.day }] as const)));

const initial: S = { view: "calendar", picked: [], parts: 0, notes: 0, signed: false };
const poster: S = { view: "proof", picked: ["renew", "checks"], parts: post.length, notes: 3, signed: true };

async function script(a: Act<S>) {
    await a.wait(800);
    // 1. Pick two moments of work: each card's chip flies into the bar.
    await a.click("card-renew");
    await a.set({ picked: ["renew"] });
    await a.wait(700);
    await a.click("card-checks");
    await a.set({ picked: ["renew", "checks"] });
    await a.wait(800);
    // 2. Draft.
    await a.click("draft");
    await a.set({ view: "drafting" });
    await a.move("rest");
    await a.wait(1800);
    // 3. The draft arrives, part by part, its notes after it.
    await a.set({ view: "proof" });
    await a.wait(250);
    for (let part = 1; part <= post.length; part += 1) {
        await a.set({ parts: part, notes: post.slice(0, part).filter(item => item.note).length });
        await a.wait(380);
    }
    await a.wait(1100);
    // 4. Sign it off.
    await a.click("sign");
    await a.set({ signed: true });
    await a.move("rest");
    await a.wait(2600);
    // Reset with a cause: a new draft from the sidebar.
    await a.click("new");
    await a.set({ ...initial });
    await a.move("rest");
    await a.wait(300);
}

const linkedIn: Array<Array<{ text: string; note?: number }>> = [
    [{ text: "This week our users kept getting signed out halfway through a task. The cause was small: we only renewed the session after the cookie had already expired." }],
    [{ text: "We moved renewal into middleware and made it proactive, five minutes before expiry.", note: 1 }, { text: " One place, every route, and four duplicated checks deleted.", note: 3 }],
];
const linkedInLength = Array.from(linkedIn.map(paragraph => paragraph.map(part => part.text).join("")).join("\n\n")).length;

const questions = [
    { q: "Does Creatifact post for me?", a: "No. A signed draft stays in Creatifact until you copy it, or open it in X with the text filled in and press post yourself." },
    { q: "Which repositories can it read?", a: "Only the ones you choose when you install the Creatifact GitHub App on your account or an organisation. You can change that list in GitHub at any time." },
    { q: "What is sent to the model that writes the drafts?", a: "Commit messages, file names and diffs from the work you pick, plus up to four related recent changes for context. Anything that looks like a secret or personal data is screened out before it is sent." },
    { q: "What if a claim can’t be backed up?", a: "The draft is rejected before you see it. Each claim has to quote at least 12 characters of your commits or diff word for word, and a second review checks it against the same evidence." },
    { q: "Can I change a draft before signing it?", a: "Yes. Edit it in place and the character count follows along. Or set it aside and sign the other one." },
];

/** A full-width band. Its ground paints on a layer that reaches past both edges and fades, so bands melt together. */
function Band({ ground, id, inner, children }: { ground?: string; id?: string; inner?: string; children: ReactNode }) {
    return (
        <section id={id} className="dm-band">
            {ground && <div className={`dm-ground ${ground}`} aria-hidden="true" />}
            <div className={["lp-section", inner].filter(Boolean).join(" ")}>{children}</div>
        </section>
    );
}

function Kicker({ n, children }: { n: string; children: ReactNode }) {
    return <p className="dm-kicker"><span>{n}</span>{children}</p>;
}

function NextLink({ href, children }: { href: string; children: ReactNode }) {
    return <a href={href} className="dm-next-link m-press">{children}<Ico icon={ArrowRight01Icon} size={16} /></a>;
}

export function Landing({ authStarting, onSignIn }: { authStarting: boolean; onSignIn: () => void }) {
    const cite = useCitations();
    const [open, setOpen] = useState<number | null>(0);
    return (
        <div className="lp dm" id="top">
            <section className="dm-hero bg-topglow">
                <Nav links={[["#formats", "Formats"], ["#citations", "Citations"], ["#reads", "What it reads"], ["#questions", "Questions"]]} onSignIn={onSignIn} authStarting={authStarting} />
                <div className="dm-hero-grid">
                    <div className="dm-copy">
                        <Enter as="h1" className="lp-h1 dm-h1">The post writer that reads <mark className="dm-hl">your commits.</mark></Enter>
                        <Enter as="p" delay={40} className="lp-lede">
                            Pick the work you shipped. Creatifact drafts X and LinkedIn posts from it, cites each claim, and posts nothing until you sign it.
                        </Enter>
                        <Enter delay={80} className="lp-actions dm-actions">
                            <a href={signInHref()} className="dk-btn dk-btn-primary dk-btn-lg m-press" onClick={onSignIn}>
                                <Ico icon={GithubIcon} /><ConnectLabel starting={authStarting} />
                            </a>
                            <a href="#formats" className="dk-btn dk-btn-quiet dk-btn-lg m-press dm-btn-down">See a sample draft<Ico icon={ArrowDown01Icon} size={16} /></a>
                        </Enter>
                        {authStarting && <p className="dm-status m-fade" role="status">Taking you to GitHub to sign in.</p>}
                        <Enter delay={120}>
                            <dl className="dm-facts">
                                <div><dt><span className="dm-chip"><Ico icon={File01Icon} size={15} /></span>Formats</dt><dd>X, up to 280 characters · LinkedIn, up to 3,000</dd></div>
                                <div><dt><span className="dm-chip"><Ico icon={PencilEdit01Icon} size={15} /></span>Drafts</dt><dd>One or two per format</dd></div>
                                <div><dt><span className="dm-chip"><Ico icon={UserCheck01Icon} size={15} /></span>Posting</dt><dd>Only by you</dd></div>
                            </dl>
                        </Enter>
                    </div>
                    <Enter delay={80} className="dm-stage-wrap">
                        <Walkthrough />
                    </Enter>
                </div>
            </section>

            <Band id="formats">
                <div className="dm-head">
                    <Kicker n="01">Formats</Kicker>
                    <h2 className="lp-h2">One stretch of work, a draft for each platform.</h2>
                    <p className="lp-lede">Both drafts come from the same work. X drafts stay within 280 characters; LinkedIn drafts have room for the story, up to 3,000.</p>
                </div>
                <div className="dm-formats">
                    <article className="dm-format">
                        <header><span className="dm-format-name"><span className="dm-chip"><Ico icon={NewTwitterIcon} size={15} /></span>X post</span><span className="dm-format-count">{postLength}/280</span></header>
                        <p className="dm-format-text"><PostText /></p>
                        <span className="dm-meter" aria-hidden="true"><i style={{ width: `${(postLength / 280) * 100}%` }} /></span>
                    </article>
                    <article className="dm-format">
                        <header><span className="dm-format-name"><span className="dm-chip"><Ico icon={Linkedin01Icon} size={15} /></span>LinkedIn post</span><span className="dm-format-count">{linkedInLength}/3,000</span></header>
                        <div className="dm-format-text">
                            {linkedIn.map((paragraph, i) => <p key={i}>{paragraph.map((part, j) => <span key={j}>{part.text}{part.note && <Sup n={part.note} />}</span>)}</p>)}
                        </div>
                        <span className="dm-meter" aria-hidden="true"><i style={{ width: `${Math.max(2, (linkedInLength / 3000) * 100)}%` }} /></span>
                    </article>
                </div>
                <NextLink href="#citations">See how each claim is checked</NextLink>
            </Band>

            <Band id="citations" ground="bg-field" inner="dm-cite">
                <div className="dm-cite-copy">
                    <Kicker n="02">Citations</Kicker>
                    <h2 className="lp-h2">Every claim points to the line it came from.</h2>
                    <p className="lp-lede">Each footnote quotes your commits word for word. Point at a number to see its line; a draft that can’t quote its claims is rejected before you see it.</p>
                    <ol className="dm-cite-notes" {...cite.hold}>
                        {notes.map(note => (
                            <li key={note.n} data-active={cite.active === note.n || undefined} onPointerEnter={() => cite.point(note.n)}>
                                <span className="lp-num">{note.n}</span>{note.claim}
                            </li>
                        ))}
                    </ol>
                    <NextLink href="#reads">See what it reads</NextLink>
                </div>
                <div className="dm-cite-figure" ref={cite.figure}>
                    <p className="dm-cite-post" {...cite.hold}><PostText active={cite.active} onHover={cite.point} /></p>
                    <div className="dm-cite-diff">
                        {/* The pause sits outside the parts that hold on hover, so Play resumes under a resting pointer. */}
                        <div className="dm-cite-commit">
                            <Ico icon={GithubIcon} size={15} /><span>relay-api</span>
                            {cite.moves && <PauseButton paused={cite.paused} onToggle={cite.toggle} what="citations" className="dm-cite-pause" />}
                        </div>
                        <div {...cite.hold}><DiffView active={cite.active} onHover={cite.point} /></div>
                    </div>
                </div>
            </Band>

            <Band id="reads" inner="dm-scope">
                <Kicker n="03">What it reads</Kicker>
                <h2 className="lp-h2">What Creatifact reads, and what it never does.</h2>
                <div className="dm-columns">
                    <div>
                        <p className="dm-col-label">It reads</p>
                        <ul className="dm-list">
                            <li><span className="dm-chip"><Ico icon={GitCommitIcon} /></span><span><b>Commits and diffs</b> from the repositories you allow when you install the GitHub App.</span></li>
                            <li><span className="dm-chip"><Ico icon={Calendar03Icon} /></span><span><b>Only the work you pick</b> from your week, plus up to four related recent changes, for context.</span></li>
                            <li><span className="dm-chip"><Ico icon={StickyNote01Icon} /></span><span><b>Your note,</b> if you add one, such as the trade-off you want mentioned.</span></li>
                        </ul>
                    </div>
                    <div>
                        <p className="dm-col-label">It never</p>
                        <ul className="dm-list">
                            <li><span className="dm-chip"><Ico icon={Sent02Icon} /></span><span><b>Posts for you.</b> You copy the draft out, or open it in X with the text filled in.</span></li>
                            <li><span className="dm-chip"><Ico icon={QuoteDownIcon} /></span><span><b>Makes a claim it can’t quote.</b> Each one must quote the diff word for word, or the draft is rejected.</span></li>
                            <li><span className="dm-chip"><Ico icon={LockKeyIcon} /></span><span><b>Shows a draft holding a secret.</b> Anything that looks like a key or personal data drops the draft.</span></li>
                        </ul>
                    </div>
                </div>
                <NextLink href="#questions">Read the questions</NextLink>
            </Band>

            <Band id="questions" inner="dm-faq">
                <Kicker n="04">Questions</Kicker>
                <h2 className="lp-h2">Questions before you connect GitHub.</h2>
                <div className="dm-faq-list">
                    {questions.map((item, i) => (
                        <div key={item.q} className="dm-faq-item" data-open={open === i || undefined}>
                            <button type="button" className="dm-faq-q m-press" aria-expanded={open === i} aria-controls={`faq-${i}`} onClick={() => setOpen(current => current === i ? null : i)}>
                                {item.q}
                                <span className="dm-faq-caret"><Ico icon={ArrowDown01Icon} /></span>
                            </button>
                            <div id={`faq-${i}`} className="m-collapse" data-hidden={open !== i || undefined} inert={open !== i}>
                                <div><p className="dm-faq-a">{item.a}</p></div>
                            </div>
                        </div>
                    ))}
                </div>
            </Band>

            <Band ground="bg-band bg-tint" inner="dm-final">
                <h2 className="lp-h2">Draft a post from this week’s work.</h2>
                <p className="lp-lede">Connect GitHub, choose the repositories Creatifact may read, and pick the work you’re proud of. The drafts open on their own page.</p>
                <div className="lp-actions dm-final-actions">
                    <a href={signInHref()} className="dk-btn dk-btn-primary dk-btn-lg m-press" onClick={onSignIn}><Ico icon={GithubIcon} /><ConnectLabel starting={authStarting} /></a>
                </div>
                <p className="lp-privacy">{PRIVACY_LINE}</p>
            </Band>
            <Footer />
        </div>
    );
}

/** How long each citation stays lit before the next one: time to find the number, then its line. */
const CITATION_DWELL = 3200;

/**
 * Steps through the citations while the figure is on screen. The reader comes first: pointing at one picks it and holds
 * there, and the steps go on from it a full dwell after the pointer leaves. Reduced motion never steps.
 */
function useCitations() {
    const figure = useRef<HTMLDivElement>(null);
    const [active, setActive] = useState(1);
    const [held, setHeld] = useState(false);
    const [paused, setPaused] = useState(false);
    const [visible, setVisible] = useState(false);
    const moves = !useReducedMotion();

    useEffect(() => {
        const element = figure.current;
        if (!element) return;
        const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.4 });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const running = moves && visible && !held && !paused;
    useEffect(() => {
        if (!running) return;
        const timer = setTimeout(() => setActive(n => n % notes.length + 1), CITATION_DWELL);
        return () => clearTimeout(timer);
    }, [running, active]);

    return {
        figure, active, moves, paused,
        point: (n: number | null) => { if (n) setActive(n); },
        toggle: () => setPaused(value => !value),
        hold: { onPointerEnter: () => setHeld(true), onPointerLeave: () => setHeld(false) },
    };
}

function PauseButton({ paused, onToggle, what, className, style }: { paused: boolean; onToggle: () => void; what: string; className?: string; style?: CSSProperties }) {
    return (
        <button type="button" className={["dm-pause m-press", className].filter(Boolean).join(" ")} aria-pressed={paused} onClick={onToggle} style={style}>
            <span className="t-icon-swap" data-state={paused ? "b" : "a"} aria-hidden="true">
                <span className="t-icon" data-icon="a"><Ico icon={PauseIcon} size={13} /></span>
                <span className="t-icon" data-icon="b"><Ico icon={PlayIcon} size={13} /></span>
            </span>
            <Swap id={paused ? "play" : "pause"} duration={150}>{`${paused ? "Play" : "Pause"} ${what}`}</Swap>
        </button>
    );
}

function Walkthrough() {
    // Anything that loops past five seconds gets a pause. Paused, the stage rests on its poster: the signed draft.
    const [paused, setPaused] = useState(false);
    return (
        <div className="dm-walk">
        <Stage width={760} height={560} initial={initial} poster={poster} script={paused ? undefined : script} className="dm-stage"
            compact={{ below: 420, width: 358, height: 560 }} cursor={{ at: { wide: { x: 600, y: 545 }, compact: { x: 300, y: 525 } } }}>
            {(s, rect, layout) => (
                <>
                    <Window url="creatifact.app/dashboard" urlShape="pill" className="dm-window"
                        sidebar={layout === "wide" ? <Sidebar /> : undefined} sidebarWidth={176}>
                        <div className="dm-doc">
                            {/* Keyed by view, so each page of the flow eases in instead of teleporting. */}
                            <div key={s.view} className="dm-view">
                                {s.view === "calendar" && <Calendar s={s} rect={rect} compact={layout === "compact"} />}
                                {s.view === "drafting" && <Drafting />}
                                {s.view === "proof" && <Proof s={s} />}
                            </div>
                        </div>
                    </Window>
                    {/* On the sidebar's empty foot (filler), right beside the motion it controls. */}
                    <PauseButton paused={paused} onToggle={() => setPaused(value => !value)} what="demo"
                        style={{ left: layout === "wide" ? 40 : 36, top: layout === "wide" ? 500 : 520 }} />
                    <span data-target="rest" style={{ position: "absolute", left: layout === "wide" ? 600 : 300, top: layout === "wide" ? 545 : 525 }} />
                </>
            )}
        </Stage>
        </div>
    );
}

function Sidebar() {
    return (
        <div className="dm-side">
            <span className="dk-logo"><span className="dk-mark" aria-hidden="true" />creatifact</span>
            <span className="dm-new" data-target="new" data-cursor="hand"><Ico icon={Add01Icon} size={14} />New draft</span>
            <span className="dm-side-label">relay-labs</span>
            <span className="dm-side-item" data-on>relay-api</span>
            <span className="dm-side-item">relay-web</span>
            <Bar w={88} h={6} tone={2} className="dm-side-bar" />
            <Bar w={64} h={6} tone={2} className="dm-side-bar" />
        </div>
    );
}

/** The compose page in miniature: the week's cards, and the bar the picks land in. */
function Calendar({ s, rect, compact }: { s: S; rect: (name: string) => Rect; compact: boolean }) {
    const days = compact ? weekCards.slice(1, 3) : weekCards;
    const chips = rect("chips");
    return (
        <div className="dm-cal">
            <div className="dm-greet">What did you ship?</div>
            <div className="dm-week">
                {days.map(day => (
                    <div key={day.day} className="dm-day" data-today={day.today || undefined}>
                        <div className="dm-day-head"><b>{day.day}</b> {day.date}</div>
                        {day.cards.length === 0 && <div className="dm-day-none">Nothing pushed</div>}
                        {day.cards.map(card => (
                            <div key={card.id} className="dm-card" data-target={`card-${card.id}`} data-cursor="hand" data-on={s.picked.includes(card.id) || undefined}>
                                <span className="dm-card-check"><Ico icon={CheckmarkCircle02Icon} size={14} /></span>
                                <span className="dm-card-title">{card.title}</span>
                                <span className="dm-card-meta">{card.meta}</span>
                            </div>
                        ))}
                    </div>
                ))}
            </div>
            <div className="dm-bar">
                <div className="dm-chips" data-target="chips">
                    {s.picked.length === 0 && <span className="dm-bar-empty">Nothing picked yet.</span>}
                    {s.picked.map((id, index) => {
                        const card = cardById.get(id)!;
                        // The chip starts where its card is and lands in the bar (stage units, so it scales with the demo).
                        const from = rect(`card-${id}`);
                        const spot = compact ? { x: 95, y: 14 + index * 34 } : { x: 95 + index * 200, y: 14 };
                        const fly = chips.width ? { "--fx": `${from.x + from.width / 2 - (chips.x + spot.x)}px`, "--fy": `${from.y + from.height / 2 - (chips.y + spot.y)}px` } as CSSProperties : undefined;
                        return <span key={id} className="dm-chip-pick" style={fly}><i>{card.day}</i><span>{card.title}</span></span>;
                    })}
                </div>
                <div className="dm-bar-row">
                    {s.picked.length > 0
                        ? <span className="dm-bar-sentence m-fade">Write an X post about <b><Swap id={s.picked.length} duration={150}>{s.picked.length === 1 ? "1 moment" : `${s.picked.length} moments`}</Swap></b> in relay-api.</span>
                        : <span className="dm-bar-hint">Tap the work you want in the post.</span>}
                    <span className="dk-btn dk-btn-primary dm-draft" data-target="draft" data-cursor="hand" data-off={s.picked.length === 0 || undefined}>Draft the proofs</span>
                </div>
            </div>
        </div>
    );
}

function Drafting() {
    return (
        <div className="dm-proofs">
            <div className="dm-title">Renew sessions in middleware <span className="dm-title-more">and 1 more</span></div>
            <div className="dm-agent"><span className="m-shimmer" data-text="Reading 2 moments and setting proofs">Reading 2 moments and setting proofs</span></div>
            <div className="dm-h3"><b>X post</b><span>Drafting…</span></div>
            <div className="dm-galley"><i className="m-line" /><i className="m-line" /><i className="m-line" /></div>
        </div>
    );
}

function Proof({ s }: { s: S }) {
    return (
        <div className="dm-proofs">
            <div className="dm-title">Renew sessions in middleware <span className="dm-title-more">and 1 more</span></div>
            <div className="dm-h3"><b>X post</b><span>{s.signed ? "Signed off" : "2 proofs · sign one"}</span></div>
            <div className="dm-proof" data-signed={s.signed || undefined}>
                <div>
                    <p className="dm-proof-meta">The fix · {postLength}/280</p>
                    <p className="dm-proof-text">
                        {post.slice(0, s.parts).map((part, i) => <span key={i} className="dm-stream">{part.text}{part.note && <Sup n={part.note} />}</span>)}
                    </p>
                    <div key={s.signed ? "signed" : "open"} className="dm-proof-actions" data-ready={s.parts === post.length || undefined} data-swap={s.signed || undefined}>
                        {s.signed
                            ? <><Stamp /><span className="dk-btn dk-btn-quiet">Copy</span><span className="dk-btn dk-btn-primary">Open in X</span></>
                            : <><span className="dk-btn dk-btn-primary" data-target="sign" data-cursor="hand">Sign off</span><span className="dk-btn dk-btn-quiet">Edit</span></>}
                    </div>
                </div>
                <div className="dm-proof-notes"><MarginNotes count={s.notes} /></div>
            </div>
        </div>
    );
}
