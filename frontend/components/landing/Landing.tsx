"use client";

// The landing page. A split hero, plain copy on the left and a walkthrough of the real flow on the right (pick a range,
// draft, read a cited draft, sign it off); then the two formats, how a citation reads, what Creatifact reads and never
// does, the questions people ask, and a close.
//
// Backgrounds are the taste skill's grounds, dealt by its pick.mjs and loaded unedited from public/taste/backgrounds.css:
// topglow under the nav, a field behind the citations, a tinted band at the close. Each band's ground melts into the page.

import { useState, type ReactNode } from "react";
import { Add01Icon, ArrowDown01Icon, ArrowRight01Icon, Calendar03Icon, File01Icon, GitCommitIcon, GithubIcon, Linkedin01Icon, LockKeyIcon, NewTwitterIcon, PauseIcon, PencilEdit01Icon, PlayIcon, QuoteDownIcon, Sent02Icon, StickyNote01Icon, UserCheck01Icon } from "@hugeicons/core-free-icons";
import { Stage } from "@/components/stageshow/stage";
import type { Act } from "@/components/stageshow/act";
import { Bar, Window } from "@/components/stageshow/window";
import { Swap } from "@/components/stageshow/motion/Swap";
import { ConnectLabel, DiffView, Enter, Footer, Ico, MarginNotes, Nav, PostText, Stamp, Sup, notes, post, postLength, signInHref } from "./parts";
import "./landing.css";

type View = "compose" | "drafting" | "proof";
type S = { scope: string; menu: boolean; view: View; parts: number; notes: number; signed: boolean };

const initial: S = { scope: "your latest push", menu: false, view: "compose", parts: 0, notes: 0, signed: false };
const poster: S = { scope: "this week", menu: false, view: "proof", parts: post.length, notes: 3, signed: true };
const ranges = ["your latest push", "today", "this week", "last week"];

async function script(a: Act<S>) {
    await a.wait(700);
    // 1. Pick the range in the sentence.
    await a.click("scope");
    await a.set({ menu: true });
    await a.wait(450);
    await a.click("range-this week");
    await a.set({ menu: false, scope: "this week" });
    await a.wait(500);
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
    { q: "What is sent to the model that writes the drafts?", a: "Commit messages, file names and diffs from the change sets in the range you picked. Anything that looks like a secret or personal data is screened out before it is sent." },
    { q: "What if a claim can’t be backed up?", a: "The draft is rejected before you see it. Each claim has to quote at least 12 characters of the change set word for word, and a second review checks it against the same evidence." },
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
    const [citation, setCitation] = useState(1);
    const [open, setOpen] = useState<number | null>(0);
    return (
        <div className="lp dm" id="top">
            <section className="dm-hero bg-topglow">
                <Nav links={[["#formats", "Formats"], ["#citations", "Citations"], ["#reads", "What it reads"], ["#questions", "Questions"]]} onSignIn={onSignIn} authStarting={authStarting} />
                <div className="dm-hero-grid">
                    <div className="dm-copy">
                        <Enter as="h1" className="lp-h1 dm-h1">The post writer that reads <mark className="dm-hl">your commits.</mark></Enter>
                        <Enter as="p" delay={40} className="lp-lede">
                            Pick a repository and a range. Creatifact drafts X and LinkedIn posts from what you pushed, cites each claim, and posts nothing until you sign it.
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
                    <p className="lp-lede">Both drafts come from the same change sets. X drafts stay within 280 characters; LinkedIn drafts have room for the story, up to 3,000.</p>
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
                    <p className="lp-lede">Each footnote quotes the change set word for word. Point at a number to see its line; a draft that can’t quote its claims is rejected before you see it.</p>
                    <ol className="dm-cite-notes">
                        {notes.map(note => (
                            <li key={note.n} data-active={citation === note.n || undefined} onPointerEnter={() => setCitation(note.n)}>
                                <span className="lp-num">{note.n}</span>{note.claim}
                            </li>
                        ))}
                    </ol>
                    <NextLink href="#reads">See what it reads</NextLink>
                </div>
                <div className="dm-cite-figure">
                    <p className="dm-cite-post"><PostText active={citation} onHover={n => n && setCitation(n)} /></p>
                    <div className="dm-cite-diff">
                        <p className="dm-cite-commit"><Ico icon={GitCommitIcon} size={15} />b4e091d · Renew sessions in middleware</p>
                        <DiffView active={citation} onHover={n => n && setCitation(n)} />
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
                            <li><span className="dm-chip"><Ico icon={Calendar03Icon} /></span><span><b>Only the range you pick:</b> your latest push, a day, a week, or exact dates.</span></li>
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
                <p className="lp-lede">Connect GitHub, choose the repositories Creatifact may read, and pick a range. Your first drafts arrive on the same page.</p>
                <div className="lp-actions dm-final-actions">
                    <a href={signInHref()} className="dk-btn dk-btn-primary dk-btn-lg m-press" onClick={onSignIn}><Ico icon={GithubIcon} /><ConnectLabel starting={authStarting} /></a>
                </div>
            </Band>
            <Footer />
        </div>
    );
}

function Walkthrough() {
    // Anything that loops past five seconds gets a pause. Paused, the stage rests on its poster: the signed draft.
    const [paused, setPaused] = useState(false);
    return (
        <div className="dm-walk">
        <Stage width={760} height={560} initial={initial} poster={poster} script={paused ? undefined : script} className="dm-stage"
            compact={{ below: 420, width: 358, height: 470 }} cursor={{ at: { wide: { x: 600, y: 470 }, compact: { x: 300, y: 420 } } }}>
            {(s, _rect, layout) => (
                <>
                    <Window url="creatifact.app/dashboard" urlShape="pill" className="dm-window"
                        sidebar={layout === "wide" ? <Sidebar /> : undefined} sidebarWidth={176}>
                        <div className="dm-doc">
                            {/* Keyed by view, so each page of the flow eases in instead of teleporting. */}
                            <div key={s.view} className="dm-view">
                                {s.view === "compose" && <Compose s={s} />}
                                {s.view === "drafting" && <Drafting />}
                                {s.view === "proof" && <Proof s={s} />}
                            </div>
                        </div>
                    </Window>
                    {/* On the sidebar's empty foot (filler), right beside the motion it controls. */}
                    <button type="button" className="dm-pause m-press" aria-pressed={paused} onClick={() => setPaused(value => !value)}
                        style={{ left: layout === "wide" ? 40 : 250, top: layout === "wide" ? 500 : 430 }}>
                        <span className="t-icon-swap" data-state={paused ? "b" : "a"} aria-hidden="true">
                            <span className="t-icon" data-icon="a"><Ico icon={PauseIcon} size={13} /></span>
                            <span className="t-icon" data-icon="b"><Ico icon={PlayIcon} size={13} /></span>
                        </span>
                        <Swap id={paused ? "play" : "pause"} duration={150}>{paused ? "Play demo" : "Pause demo"}</Swap>
                    </button>
                    <span data-target="rest" style={{ position: "absolute", left: layout === "wide" ? 600 : 300, top: layout === "wide" ? 470 : 420 }} />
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

function Compose({ s }: { s: S }) {
    return (
        <div className="dm-compose">
            <div className="dm-greet">Good morning, Maya.</div>
            <div className="dm-card">
                <div className="dm-sentence">
                    Write an X post about{" "}
                    <span className="dm-pick-wrap">
                        <span className="dm-pick" data-target="scope" data-cursor="hand" data-open={s.menu || undefined}><Swap id={s.scope} duration={150}>{s.scope}</Swap></span>
                        <span className="dm-menu" data-open={s.menu || undefined}>
                            {ranges.map(range => <span key={range} className="dm-menu-item" data-target={`range-${range}`} data-cursor="hand" data-on={range === s.scope || undefined}>{range}</span>)}
                        </span>
                    </span>{" "}
                    in <span className="dm-word">relay-api</span>.
                </div>
                <div className="dm-note">Anything to emphasise?</div>
                <span className="dk-btn dk-btn-primary dm-draft" data-target="draft" data-cursor="hand">Draft the proofs</span>
            </div>
            <ol className="dm-next">
                <li><span>I.</span><b>Reads the work</b><Bar w={120} h={5} tone={2} /><Bar w={84} h={5} tone={2} /></li>
                <li><span>II.</span><b>Sets the drafts</b><Bar w={110} h={5} tone={2} /><Bar w={92} h={5} tone={2} /></li>
                <li><span>III.</span><b>Waits for you</b><Bar w={124} h={5} tone={2} /><Bar w={70} h={5} tone={2} /></li>
            </ol>
        </div>
    );
}

function Drafting() {
    return (
        <div className="dm-proofs">
            <div className="dm-title">This week</div>
            <div className="dm-agent"><span className="m-shimmer" data-text="Reading 6 change sets and setting drafts">Reading 6 change sets and setting drafts</span></div>
            <div className="dm-h3"><b>X post</b><span>Drafting…</span></div>
            <div className="dm-galley"><i className="m-line" /><i className="m-line" /><i className="m-line" /></div>
        </div>
    );
}

function Proof({ s }: { s: S }) {
    return (
        <div className="dm-proofs">
            <div className="dm-title">This week</div>
            <div className="dm-h3"><b>X post</b><span>{s.signed ? "Signed off" : "2 drafts · sign one"}</span></div>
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
