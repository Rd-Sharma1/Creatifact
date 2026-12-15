"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** Re-keyed text that swaps in through a 4px rise and a 2px blur (150ms). */
export function Swap({ children, k }: { children: ReactNode; k: string }) {
    return <span key={k} className="m-swap">{children}</span>;
}

/** Status text with a light sweeping across the glyphs while work is in progress. */
export function Shimmer({ text }: { text: string }) {
    return <span className="m-shimmer" data-text={text}>{text}</span>;
}

/**
 * transitions-dev "Number subtle change": the digits that changed cross-fade in place, rising when the value goes up
 * and falling when it goes down; unchanged digits stay still.
 */
export function Subtle({ value }: { value: number }) {
    const previous = useRef(value);
    const [frame, setFrame] = useState({ prev: String(value), next: String(value), dir: 1, key: 0 });
    useLayoutEffect(() => {
        if (previous.current === value) return;
        setFrame(current => ({ prev: String(previous.current), next: String(value), dir: value >= previous.current ? 1 : -1, key: current.key + 1 }));
        previous.current = value;
    }, [value]);
    const same = frame.prev.length === frame.next.length;
    return (
        <span key={frame.key} className={`t-subtle-number${frame.key ? " is-animating" : ""}`} style={{ "--subtle-dir": frame.dir } as CSSProperties} aria-label={frame.next}>
            {[...frame.next].map((ch, i) => same && frame.prev[i] === ch
                ? <span key={i} aria-hidden="true">{ch}</span>
                : <span key={i} className="t-subtle-slot" aria-hidden="true">
                    {same && <span className="t-subtle-old">{frame.prev[i]}</span>}
                    <span className="t-subtle-new">{ch}</span>
                </span>)}
        </span>
    );
}
