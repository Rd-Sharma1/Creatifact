import { notFound } from "next/navigation";
import type { ReactNode } from "react";

/** Development only: in production these routes don't exist. */
export default function WorstCaseLayout({ children }: { children: ReactNode }) {
    if (process.env.NODE_ENV === "production") notFound();
    return children;
}
