import { z } from "zod";

const DAY_MS = 86_400_000;

const IANA_NAME = /^[A-Za-z][A-Za-z0-9_+\-]*(\/[A-Za-z0-9_+\-]+)*$/;

/**
 * Accepts IANA names the runtime can format, including aliases such as `UTC` and `Asia/Kolkata`
 * that `Intl.supportedValuesOf("timeZone")` leaves out of its canonical list. Bare offsets such as
 * `+05:30` are not IANA names and are rejected.
 */
export function isSupportedTimeZone(value: string): boolean {
    if (!IANA_NAME.test(value)) return false;
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: value });
        return true;
    } catch {
        return false;
    }
}

export const timeZoneSchema = z.string().min(1).max(64).refine(isSupportedTimeZone, {
    message: "timeZone must be a supported IANA time zone",
});

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
    let formatter = formatters.get(timeZone);
    if (!formatter) {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone,
            hourCycle: "h23",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
        });
        formatters.set(timeZone, formatter);
    }
    return formatter;
}

function zonedParts(instant: Date, timeZone: string) {
    const parts: Record<string, number> = {};
    for (const part of formatterFor(timeZone).formatToParts(instant)) {
        if (part.type !== "literal") parts[part.type] = Number(part.value);
    }
    return {
        year: parts.year!,
        month: parts.month!,
        day: parts.day!,
        hour: parts.hour!,
        minute: parts.minute!,
        second: parts.second!,
    };
}

function utcDay(date: string): number {
    const [year, month, day] = date.split("-").map(Number);
    return Date.UTC(year!, month! - 1, day!);
}

function formatUtcDay(epochMs: number): string {
    return new Date(epochMs).toISOString().slice(0, 10);
}

/** The calendar date (YYYY-MM-DD) of `instant` in `timeZone`. */
export function zonedDate(instant: Date, timeZone: string): string {
    const { year, month, day } = zonedParts(instant, timeZone);
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function addDays(date: string, days: number): string {
    return formatUtcDay(utcDay(date) + days * DAY_MS);
}

export function daysBetween(from: string, to: string): number {
    return Math.round((utcDay(to) - utcDay(from)) / DAY_MS);
}

/** Monday = 0 … Sunday = 6. */
export function daysSinceMonday(date: string): number {
    return (new Date(utcDay(date)).getUTCDay() + 6) % 7;
}

function offsetMs(instant: Date, timeZone: string): number {
    const parts = zonedParts(instant, timeZone);
    const wallClock = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return wallClock - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant at which `date` begins in `timeZone`; the second pass settles days that start on a DST change. */
export function startOfZonedDay(date: string, timeZone: string): Date {
    const wallClock = utcDay(date);
    const firstGuess = wallClock - offsetMs(new Date(wallClock), timeZone);
    return new Date(wallClock - offsetMs(new Date(firstGuess), timeZone));
}

/** Half-open instant bounds covering the calendar days `from` through `to` (inclusive) in `timeZone`. */
export function zonedDayBounds(from: string, to: string, timeZone: string): { fromInclusive: Date; toExclusive: Date } {
    return { fromInclusive: startOfZonedDay(from, timeZone), toExclusive: startOfZonedDay(addDays(to, 1), timeZone) };
}
