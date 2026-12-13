import type { ArtifactCandidate, ArtifactRequestScope, ArtifactRequestStatus, ArtifactType } from "./api";

export const typeName: Record<ArtifactType, string> = { X_POST: "X post", LINKEDIN_POST: "LinkedIn post" };
export const typeLimit: Record<ArtifactType, number> = { X_POST: 280, LINKEDIN_POST: 3000 };

/** Character count as the editor and the server both see it (code points, not UTF-16 units). */
export function characterCount(text: string): number {
    return Array.from(text).length;
}

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
export function roman(n: number): string {
    return ROMAN[n - 1] ?? String(n);
}

export function greeting(hour: number): string {
    if (hour < 5) return "Working late";
    if (hour < 12) return "Good morning";
    if (hour < 18) return "Good afternoon";
    return "Good evening";
}

/** Formats a `YYYY-MM-DD` date as "Dec 8" without shifting it through UTC. */
export function shortDate(isoDate: string): string {
    const [year, month, day] = isoDate.split("-").map(Number);
    return new Date(year!, month! - 1, day!).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** The scope as it reads inside a sentence: "Write an X post about this week". */
export function scopePhrase(scope: ArtifactRequestScope | null): string {
    if (!scope) return "your latest push";
    switch (scope.type) {
        case "LATEST": return "your latest push";
        case "TODAY": return "today";
        case "YESTERDAY": return "yesterday";
        case "THIS_WEEK": return "this week";
        case "LAST_WEEK": return "last week";
        case "DATE_RANGE": return scope.from === scope.to ? shortDate(scope.from) : `${shortDate(scope.from)} – ${shortDate(scope.to)}`;
    }
}

/** The scope as a heading: "This week", "Latest push", "Dec 8 – Dec 12". */
export function scopeTitle(scope: ArtifactRequestScope | null): string {
    if (!scope || scope.type === "LATEST") return "Latest push";
    const phrase = scopePhrase(scope);
    return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

export type RequestPhase = "QUEUED" | "DRAFTING" | "READY" | "SIGNED" | "FAILED";

export function requestPhase(status: ArtifactRequestStatus, approvedTypes: number, requestedTypes: number): RequestPhase {
    if (status === "PENDING") return "QUEUED";
    if (status === "GENERATING") return "DRAFTING";
    if (status === "FAILED" && approvedTypes === 0) return "FAILED";
    return approvedTypes > 0 && approvedTypes >= requestedTypes ? "SIGNED" : "READY";
}

export const phaseLabel: Record<RequestPhase, string> = {
    QUEUED: "Queued",
    DRAFTING: "Drafting",
    READY: "Ready to sign",
    SIGNED: "Signed off",
    FAILED: "Didn’t finish",
};

export type ArrangedProof = { candidate: ArtifactCandidate; number: number; hidden: boolean };
export type ProofArrangement = { proofs: ArrangedProof[]; setAside: number; others: number };

/**
 * Orders one format's candidates and decides which are tucked away. Tucked proofs stay in
 * the list (marked hidden) so the page can collapse them in place instead of removing them.
 */
export function arrangeProofs(
    candidates: ArtifactCandidate[],
    options: { approved: boolean; showSetAside: boolean; showOthers: boolean },
): ProofArrangement {
    const ordered = [...candidates].sort((left, right) => left.ordinal - right.ordinal);
    let setAside = 0;
    let others = 0;
    const proofs = ordered.map((candidate, index) => {
        let hidden = false;
        if (candidate.status === "DISCARDED") {
            setAside += 1;
            hidden = !options.showSetAside;
        } else if (options.approved && candidate.status !== "SELECTED") {
            others += 1;
            hidden = !options.showOthers;
        }
        return { candidate, number: index + 1, hidden };
    });
    return { proofs, setAside, others };
}

/** Repositories grouped by owner, keeping the order the API returned them in. */
export function groupByOwner<T extends { owner: string }>(repositories: readonly T[]): Array<{ owner: string; repositories: T[] }> {
    const groups = new Map<string, T[]>();
    for (const repository of repositories) {
        const group = groups.get(repository.owner);
        if (group) group.push(repository);
        else groups.set(repository.owner, [repository]);
    }
    return Array.from(groups, ([owner, items]) => ({ owner, repositories: items }));
}

/** The repository picked last time if it is still authorized, otherwise the first one. */
export function defaultRepositoryId(repositories: readonly { id: string }[], rememberedId: string | null): string {
    if (rememberedId && repositories.some(repository => repository.id === rememberedId)) return rememberedId;
    return repositories[0]?.id ?? "";
}
