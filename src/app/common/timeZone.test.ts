import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays, daysBetween, daysSinceMonday, isSupportedTimeZone, startOfZonedDay, timeZoneSchema, zonedDate, zonedDayBounds } from "./timeZone.js";

describe("time zone helpers", () => {
    it("accepts canonical zones and the aliases browsers report, and rejects unknown zones", () => {
        for (const zone of ["UTC", "Europe/Berlin", "Asia/Kolkata", "Asia/Calcutta", "America/New_York", "America/Argentina/Buenos_Aires", "Etc/GMT+5"]) {
            assert.equal(isSupportedTimeZone(zone), true, zone);
        }
        for (const zone of ["Mars/Olympus", "", "+05:30", "../UTC"]) {
            assert.equal(isSupportedTimeZone(zone), false, zone);
        }
        assert.equal(timeZoneSchema.safeParse("Not/AZone").success, false);
        assert.equal(timeZoneSchema.safeParse("x".repeat(65)).success, false);
    });

    it("reads the calendar date of an instant in a zone", () => {
        const instant = new Date("2026-12-08T20:30:00Z");
        assert.equal(zonedDate(instant, "UTC"), "2026-12-08");
        assert.equal(zonedDate(instant, "Asia/Kolkata"), "2026-12-09");
        assert.equal(zonedDate(new Date("2026-12-09T03:00:00Z"), "America/Los_Angeles"), "2026-12-08");
    });

    it("does calendar arithmetic across month and year ends", () => {
        assert.equal(addDays("2026-12-31", 1), "2027-01-01");
        assert.equal(addDays("2026-03-01", -1), "2026-02-28");
        assert.equal(daysBetween("2026-12-01", "2026-12-31"), 30);
        assert.equal(daysBetween("2026-12-08", "2026-12-08"), 0);
        assert.equal(daysSinceMonday("2026-12-14"), 0);
        assert.equal(daysSinceMonday("2026-12-13"), 6);
    });

    it("finds the start of a day, including days that begin or end on a DST change", () => {
        assert.deepEqual(startOfZonedDay("2026-12-09", "Asia/Kolkata"), new Date("2026-12-08T18:30:00Z"));
        // New York springs forward on 2026-03-08 and falls back on 2026-11-01.
        assert.deepEqual(startOfZonedDay("2026-03-08", "America/New_York"), new Date("2026-03-08T05:00:00Z"));
        assert.deepEqual(startOfZonedDay("2026-03-09", "America/New_York"), new Date("2026-03-09T04:00:00Z"));
        assert.deepEqual(zonedDayBounds("2026-11-01", "2026-11-01", "America/New_York"), {
            fromInclusive: new Date("2026-11-01T04:00:00Z"),
            toExclusive: new Date("2026-11-02T05:00:00Z"),
        });
    });
});
