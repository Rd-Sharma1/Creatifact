"use client";

import type { ReactNode } from "react";

/** Re-keyed text that swaps in through a 4px rise and a 2px blur (150ms). */
export function Swap({ children, k }: { children: ReactNode; k: string }) {
    return <span key={k} className="m-swap">{children}</span>;
}

/** Status text with a light sweeping across the glyphs while work is in progress. */
export function Shimmer({ text }: { text: string }) {
    return <span className="m-shimmer" data-text={text}>{text}</span>;
}
