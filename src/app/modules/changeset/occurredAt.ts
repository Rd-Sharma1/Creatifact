/** The newest commit's time; now when there is none, or when a wrong clock puts it in the future. */
export function occurredAtFrom(newestCommitAt: string | null | undefined, now = new Date()): Date {
    const time = newestCommitAt ? Date.parse(newestCommitAt) : Number.NaN;
    return Number.isFinite(time) && time < now.getTime() ? new Date(time) : now;
}
