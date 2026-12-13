"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { apiUrl, getCurrentUser } from "@/lib/api";
import { roman } from "@/lib/presentation";
import { Shimmer, StreamText, useLoop } from "@/components/desk/motion";

/* Explanation, not data: a looping sketch of one request (first-visit page, so it may move). */
const SHOT_STEPS = [1600, 1500, 2800] as const;

function ProductShot() {
    const step = useLoop(SHOT_STEPS);
    return (
        <div className="dk-shot" aria-hidden="true">
            <div className="dk-shot-side"><span className="dk-mark" /><i /><i /><i /><i /></div>
            <div className="dk-shot-main">
                <div>
                    <p className="dk-kicker">Compose</p>
                    <p className="dk-sentence" style={{ fontSize: 24 }}>Write <span className="dk-pick">an X post</span> about <span className="dk-pick">this week</span> in <span className="dk-pick">relay-api</span>.</p>
                    <div className="dk-shot-proof">
                        {step === 0 && <p className="dk-mute">The proof sets here.</p>}
                        {step === 1 && <p><Shimmer text="Reading 4 change sets and setting proofs" /></p>}
                        {step >= 2 && <p><StreamText text="Users were getting signed out mid-session. Renewal now happens five minutes before expiry — once, in middleware." /><sup className="dk-sup m-fade">1,2</sup></p>}
                    </div>
                </div>
                <div className="dk-shot-notes">
                    {step >= 2 && (
                        <ol className="dk-notes m-fade" style={{ padding: 0, border: 0, "--d": "500ms" } as CSSProperties}>
                            <li><span className="dk-num">1</span><span>Renews before the cookie expires<span className="dk-mono">change set a81f2c7</span></span></li>
                            <li><span className="dk-num">2</span><span>Handled once, in middleware<span className="dk-mono">change set b4e091d</span></span></li>
                        </ol>
                    )}
                </div>
            </div>
        </div>
    );
}

const method = [
    ["Pick the stretch of work", "A repository and a range: your latest push, today, this week, or any dates you choose."],
    ["Read three proofs", "Each one takes a different angle, and every claim is footnoted to the change it came from."],
    ["Sign off with sources", "Edit, set aside or sign. Copy it out or open it in X. Nothing posts on its own."],
] as const;

export default function LandingPage() {
    const router = useRouter();
    const [authStarting, setAuthStarting] = useState(false);

    useEffect(() => {
        let active = true;
        getCurrentUser().then(() => {
            if (active) router.replace("/dashboard");
        }).catch(() => {
            // The public landing page stays available when the API is offline or signed out.
        });
        return () => { active = false; };
    }, [router]);

    const signInUrl = apiUrl("/api/auth/github");

    return (
        <main className="dk-land">
            <nav className="dk-lnav" aria-label="Site">
                <a href="/" className="dk-logo" aria-label="Creatifact home"><span className="dk-mark" aria-hidden="true" />creatifact</a>
                <div className="dk-lnav-links"><a href="#method">How it works</a></div>
                <div className="dk-lnav-end">
                    <a className="dk-btn dk-btn-text m-press" href={signInUrl} onClick={() => setAuthStarting(true)}>Sign in</a>
                </div>
            </nav>

            <header className="dk-hero">
                <p className="dk-kicker m-rise">GitHub activity → posts you’d sign</p>
                <h1 className="dk-h1 m-rise" style={{ "--d": "60ms" } as CSSProperties}>Your work, <em>ready to share.</em></h1>
                <p className="dk-lede m-rise" style={{ "--d": "100ms" } as CSSProperties}>
                    Creatifact reads what you pushed and drafts posts for X and LinkedIn. Every claim cites the change it came from, and nothing goes out without your sign-off.
                </p>
                <div className="dk-cta m-rise" style={{ "--d": "140ms" } as CSSProperties}>
                    <a className="dk-btn dk-btn-primary dk-btn-lg m-press" href={signInUrl} onClick={() => setAuthStarting(true)}>
                        {authStarting ? "Opening GitHub…" : "Continue with GitHub"}
                    </a>
                    <a className="dk-btn dk-btn-quiet dk-btn-lg m-press" href="#method">How it works</a>
                </div>
                {authStarting && <p className="dk-status" role="status">Taking you to GitHub to sign in.</p>}
            </header>

            <div className="dk-shot-stage m-rise" style={{ "--d": "220ms" } as CSSProperties}><ProductShot /></div>

            <section id="method" className="dk-method" aria-label="How it works">
                {method.map(([title, body], index) => (
                    <article key={title}><span className="dk-roman">{roman(index + 1)}.</span><h3>{title}</h3><p>{body}</p></article>
                ))}
            </section>

            <footer className="dk-lfoot"><span>creatifact</span><span>built from your work · finished by you</span></footer>
        </main>
    );
}
