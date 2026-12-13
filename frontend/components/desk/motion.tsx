"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

/** Re-keyed text that swaps in through a 4px rise and a 2px blur (150ms). */
export function Swap({ children, k }: { children: ReactNode; k: string }) {
    return <span key={k} className="m-swap">{children}</span>;
}

/** Status text with a light sweeping across the glyphs while work is in progress. */
export function Shimmer({ text }: { text: string }) {
    return <span className="m-shimmer" data-text={text}>{text}</span>;
}

/** Words resolve one after another; screen readers get the whole sentence at once. */
export function StreamText({ text, gap = 24 }: { text: string; gap?: number }) {
    let index = 0;
    return (
        <span aria-label={text}>
            {text.split(/(\s+)/).map((part, key) => /^\s+$/.test(part)
                ? <span key={key} aria-hidden="true">{part}</span>
                : <span key={key} aria-hidden="true" className="m-word" style={{ "--d": `${(index++) * gap}ms` } as CSSProperties}>{part}</span>)}
        </span>
    );
}

/**
 * Steps through an illustrative sequence and loops. With reduced motion it rests on the
 * final step, so the explanation is still complete without the movement.
 */
export function useLoop(stepsMs: readonly number[]): number {
    const [step, setStep] = useState(0);
    const [reduced, setReduced] = useState(false);

    useEffect(() => {
        const query = window.matchMedia("(prefers-reduced-motion: reduce)");
        const update = () => setReduced(query.matches);
        update();
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, []);

    useEffect(() => {
        if (reduced) return;
        const delay = step >= stepsMs.length ? 2600 : stepsMs[step];
        const timer = setTimeout(() => setStep(current => current >= stepsMs.length ? 0 : current + 1), delay);
        return () => clearTimeout(timer);
    }, [step, stepsMs, reduced]);

    return reduced ? stepsMs.length : step;
}
