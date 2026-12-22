import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ArtifactCandidate } from "./api.js";
import { failureMessage, resumeTime, retrySelection, startFailure, addDays, arrangeProofs, dayName, formatCount, quoteOpening, lookupWindow, momentLabel, requestHeading, statusLabel, characterCount, dayLabel, defaultRepositoryId, greeting, groupByOwner, historyStatus, historyTitle, isRetrying, localDate, mondayOf, relativeTime, week, weekSpan, requestPhase, roman, scopePhrase, scopeTitle } from "./presentation.js";

function candidate(id: string, ordinal: number, status: ArtifactCandidate["status"]): ArtifactCandidate {
    return {
        id,
        artifactRequestId: "request-1",
        type: "X_POST",
        ordinal,
        angle: "The fix",
        content: "Draft",
        evidence: [],
        status,
        createdAt: "2026-12-12T00:00:00Z",
        updatedAt: "2026-12-12T00:00:00Z",
    };
}

describe("scope wording", () => {
    it("reads presets as a phrase inside the request sentence", () => {
        assert.equal(scopePhrase({ type: "THIS_WEEK" }), "this week");
        assert.equal(scopePhrase({ type: "LATEST" }), "your latest push");
        assert.equal(scopePhrase(null), "your latest push");
    });

    it("formats date ranges without shifting days through UTC", () => {
        assert.equal(scopePhrase({ type: "DATE_RANGE", from: "2026-12-08", to: "2026-12-12" }), "Dec 8 – Dec 12");
        assert.equal(scopePhrase({ type: "DATE_RANGE", from: "2026-12-01", to: "2026-12-01" }), "Dec 1");
    });

    it("capitalises the phrase for headings", () => {
        assert.equal(scopeTitle({ type: "LAST_WEEK" }), "Last week");
        assert.equal(scopeTitle({ type: "LATEST" }), "Latest push");
    });
});

describe("small formatters", () => {
    it("greets by hour", () => {
        assert.equal(greeting(3), "Working late");
        assert.equal(greeting(9), "Good morning");
        assert.equal(greeting(14), "Good afternoon");
        assert.equal(greeting(20), "Good evening");
    });

    it("numbers proofs in roman numerals and falls back to digits", () => {
        assert.equal(roman(3), "III");
        assert.equal(roman(12), "12");
    });

    it("counts code points, matching the editor limit", () => {
        assert.equal(characterCount("ship 🚀"), 6);
    });
});

describe("request phase", () => {
    it("maps request status and approvals to what the page says", () => {
        assert.equal(requestPhase("PENDING", 0, 1), "QUEUED");
        assert.equal(requestPhase("GENERATING", 0, 1), "DRAFTING");
        assert.equal(requestPhase("COMPLETED", 0, 2), "READY");
        assert.equal(requestPhase("COMPLETED", 1, 2), "READY");
        assert.equal(requestPhase("COMPLETED", 2, 2), "SIGNED");
        assert.equal(requestPhase("FAILED", 0, 1), "FAILED");
        assert.equal(requestPhase("FAILED", 0, 1, true), "RETRYING");
    });
});

describe("proof arrangement", () => {
    it("orders by ordinal and tucks set-aside proofs unless asked to show them", () => {
        const list = [candidate("b", 2, "DISCARDED"), candidate("a", 1, "READY"), candidate("c", 3, "READY")];
        const hidden = arrangeProofs(list, { approved: false, showSetAside: false, showOthers: false });
        assert.deepEqual(hidden.proofs.map(p => [p.candidate.id, p.number, p.hidden]), [["a", 1, false], ["b", 2, true], ["c", 3, false]]);
        assert.equal(hidden.setAside, 1);
        assert.equal(arrangeProofs(list, { approved: false, showSetAside: true, showOthers: false }).proofs[1]!.hidden, false);
    });

    it("keeps only the signed proof in view once a format is approved", () => {
        const list = [candidate("a", 1, "READY"), candidate("b", 2, "SELECTED"), candidate("c", 3, "DISCARDED")];
        const result = arrangeProofs(list, { approved: true, showSetAside: false, showOthers: false });
        assert.deepEqual(result.proofs.map(p => p.hidden), [true, false, true]);
        assert.equal(result.others, 1);
        assert.equal(result.setAside, 1);
        assert.deepEqual(arrangeProofs(list, { approved: true, showSetAside: false, showOthers: true }).proofs.map(p => p.hidden), [false, false, true]);
    });
});

describe("groupByOwner", () => {
    it("groups repositories by owner in the order they arrived", () => {
        const groups = groupByOwner([
            { id: "1", owner: "relay-labs", name: "relay-api" },
            { id: "2", owner: "maya", name: "notes" },
            { id: "3", owner: "relay-labs", name: "relay-web" },
        ]);
        assert.deepEqual(groups.map(group => [group.owner, group.repositories.map(item => item.name)]), [
            ["relay-labs", ["relay-api", "relay-web"]],
            ["maya", ["notes"]],
        ]);
    });
});

describe("defaultRepositoryId", () => {
    const repositories = [{ id: "a" }, { id: "b" }];

    it("returns the remembered repository while it is still authorized", () => {
        assert.equal(defaultRepositoryId(repositories, "b"), "b");
    });

    it("falls back to the first repository", () => {
        assert.equal(defaultRepositoryId(repositories, "gone"), "a");
        assert.equal(defaultRepositoryId(repositories, null), "a");
        assert.equal(defaultRepositoryId([], "a"), "");
    });
});

describe("weeks", () => {
    it("starts weeks on Monday and stops this week at today", () => {
        assert.equal(mondayOf("2026-12-11"), "2026-12-07");
        assert.equal(mondayOf("2026-12-07"), "2026-12-07");
        assert.equal(mondayOf("2026-12-13"), "2026-12-07");
        assert.deepEqual(week("THIS_WEEK", "2026-12-11"), { days: ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"], from: "2026-12-07", to: "2026-12-11" });
        const last = week("LAST_WEEK", "2026-12-11");
        assert.equal(last.from, "2026-11-30");
        assert.equal(last.to, "2026-12-06");
    });

    it("reads the calendar in the user's zone", () => {
        const instant = new Date("2026-12-10T23:30:00Z");
        assert.equal(localDate(instant, "UTC"), "2026-12-10");
        assert.equal(localDate(instant, "Asia/Kolkata"), "2026-12-11");
        assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    });

    it("labels days and spans", () => {
        assert.deepEqual(dayLabel("2026-12-07"), { weekday: "Mon", short: "7 Dec" });
        assert.equal(weekSpan("2026-12-07", "2026-12-13"), "7 – 13 Dec");
        assert.equal(weekSpan("2026-11-30", "2026-12-06"), "30 Nov – 6 Dec");
    });
});

describe("recent requests", () => {
    const base = { id: "r", repository: { id: "a", owner: "o", name: "api" }, scope: null, artifactTypes: ["X_POST" as const], approvedTypes: [], headline: "Renew sessions", createdAt: "2026-12-11T12:00:00Z" };
    const now = new Date("2026-12-11T15:00:00Z");

    it("says status in words", () => {
        assert.equal(historyStatus({ ...base, status: "GENERATING" }, now), "drafting…");
        assert.equal(historyStatus({ ...base, status: "FAILED" }, now), "didn’t finish");
        assert.equal(historyStatus({ ...base, status: "COMPLETED" }, now), "3h ago");
        assert.equal(relativeTime("2026-12-10T12:00:00Z", now), "yesterday");
    });

    it("says a failure is being retried only when the server says so, whatever its age", () => {
        const justNow = new Date(base.createdAt);
        assert.equal(historyStatus({ ...base, status: "FAILED", willRetry: true }, now), "trying again…");
        assert.equal(historyStatus({ ...base, status: "FAILED", willRetry: false }, justNow), "didn’t finish");
        // An API older than this page doesn't send willRetry.
        assert.equal(historyStatus({ ...base, status: "FAILED" }, justNow), "didn’t finish");
        assert.equal(isRetrying({ status: "COMPLETED", willRetry: true }), false);
    });

    it("titles a request by its headline", () => {
        assert.equal(historyTitle({ ...base, status: "COMPLETED" }), "Renew sessions");
        assert.equal(historyTitle({ ...base, status: "FAILED", headline: null }), "Draft that didn’t finish");
    });

    it("words a picked-moments scope as a count", () => {
        assert.equal(scopePhrase({ type: "CHANGE_SETS", changeSetIds: ["a", "b", "c"] }), "3 moments");
        assert.equal(scopeTitle({ type: "CHANGE_SETS", changeSetIds: ["a"] }), "1 moment");
    });
});

describe("naming a request's moments", () => {
    const renew = { headline: "Renew sessions in middleware", date: "2026-12-08", routine: false };
    const bump = { headline: "Update dependencies", date: "2026-12-09", routine: true };

    it("labels a moment by day and headline, never by id", () => {
        assert.equal(momentLabel(renew, renew.date), "Tue · Renew sessions in middleware");
        assert.equal(momentLabel(bump, bump.date), "Wed · Housekeeping");
    });

    it("adds the date to a day outside this week, so two Mondays read differently", () => {
        assert.equal(dayName("2026-12-14", "2026-12-16"), "Mon");
        assert.equal(dayName("2026-12-07", "2026-12-16"), "Mon 7 Dec");
        assert.equal(dayName("2026-12-13", "2026-12-14"), "Sun 13 Dec");
    });

    it("separates thousands", () => {
        assert.equal(formatCount(1), "1");
        assert.equal(formatCount(184_203), "184,203");
    });

    it("shortens only quotes that are clearly long, without splitting an emoji", () => {
        assert.equal(quoteOpening("fix: login"), null);
        assert.equal(quoteOpening("a".repeat(150)), null);
        assert.equal(quoteOpening("🚢".repeat(200)), `${"🚢".repeat(120)}…`);
    });

    it("heads a picked-moments request with its first real moment and a count", () => {
        const scope = { type: "CHANGE_SETS" as const, changeSetIds: ["a", "b", "c"] };
        assert.deepEqual(requestHeading(scope, [bump, renew, undefined]), { title: "Renew sessions in middleware", more: 2 });
        assert.deepEqual(requestHeading(scope, [undefined, undefined, undefined]), { title: "3 moments", more: 0 });
        assert.deepEqual(requestHeading({ type: "THIS_WEEK" }, []), { title: "This week", more: 0 });
    });

    it("looks moments up in the 31 days up to the request, in the user's zone", () => {
        assert.deepEqual(lookupWindow("2026-12-15T23:30:00Z", "Asia/Kolkata"), { from: "2026-11-16", to: "2026-12-16" });
    });

    it("says how many formats are signed", () => {
        assert.equal(statusLabel("READY", 1, 2), "1 of 2 signed");
        assert.equal(statusLabel("READY", 0, 2), "Ready to sign");
        assert.equal(statusLabel("SIGNED", 2, 2), "Signed off");
    });
});

describe("when drafting can't go on", () => {
    it("explains each failure, and reads a missing reason as ours", () => {
        assert.equal(failureMessage("AI_UNAVAILABLE"), "The AI service didn’t respond. Try again in a few minutes.");
        assert.match(failureMessage("DRAFTS_REJECTED"), /^We couldn’t back up every claim with your code/);
        const ours = "Something went wrong on our side. Your selection is still here, so you can try again.";
        assert.equal(failureMessage("INTERNAL"), ours);
        assert.equal(failureMessage(null), ours);
        assert.equal(failureMessage(undefined), ours);
    });

    it("says when drafting resumes, in the user's own time", () => {
        const now = new Date("2026-12-21T15:00:00Z");
        assert.equal(resumeTime("2026-12-22T00:00:00Z", now, "Asia/Kolkata"), "Tue 22 Dec, 05:30");
        assert.equal(resumeTime("2026-12-22T00:00:00Z", now, "America/New_York"), "19:00");
        const paused = (resumesAt: string | null) => startFailure({ status: 503, code: "GENERATION_PAUSED", details: { resumesAt } }, now, "America/New_York");
        assert.equal(paused("2026-12-22T00:00:00Z"), "We’ve reached today’s drafting capacity. Try again after 19:00.");
        assert.equal(paused(null), "Drafting is paused right now. Please try again later.");
    });

    it("says which draft limit was reached and when it lifts, in the user's own time", () => {
        const now = new Date("2026-12-22T15:00:00Z");
        const limited = (limit: string, resetsAt: string | null, timeZone = "Asia/Kolkata") => startFailure({ status: 429, code: "USAGE_LIMIT_REACHED", details: { limit, resetsAt } }, now, timeZone);
        assert.equal(limited("DAILY", "2026-12-22T17:10:00Z"), "You’ve used today’s drafts. Your next one is free at 22:40.");
        assert.equal(limited("DAILY", "2026-12-23T04:00:00Z"), "You’ve used today’s drafts. Your next one is free at Wed 23 Dec, 09:30.");
        assert.equal(limited("MONTHLY", "2027-01-04T20:00:00Z"), "You’ve used this month’s free drafts. More on 5 Jan.");
        assert.equal(limited("MONTHLY", "2027-01-04T20:00:00Z", "America/New_York"), "You’ve used this month’s free drafts. More on 4 Jan.");
        assert.equal(limited("CONCURRENT", "2026-12-22T15:10:00Z"), "One draft at a time. We’ll finish this one first.");
    });

    it("keeps to the first sentence when the limit has no reset time, and to the API's words for a limit it doesn't know", () => {
        const limited = (limit: string) => startFailure({ status: 429, code: "USAGE_LIMIT_REACHED", details: { limit, resetsAt: null } }, new Date(), "UTC");
        assert.equal(limited("DAILY"), "You’ve used today’s drafts.");
        assert.equal(limited("MONTHLY"), "You’ve used this month’s free drafts.");
        assert.equal(limited("CONCURRENT"), "One draft at a time. We’ll finish this one first.");
        assert.equal(limited("WEEKLY"), null);
    });

    it("treats a queue we can't reach like any other fault of ours, and leaves the rest alone", () => {
        const now = new Date();
        assert.match(startFailure({ status: 502, code: "UPSTREAM_PROVIDER_ERROR", details: {} }, now, "UTC")!, /^Something went wrong on our side/);
        assert.match(startFailure({ status: 500, code: "INTERNAL_ERROR", details: {} }, now, "UTC")!, /^Something went wrong on our side/);
        assert.equal(startFailure({ status: 404, code: "NOT_FOUND", details: {} }, now, "UTC"), null);
    });

    it("starts a new attempt from the picks, or from what a range was drafted about", () => {
        assert.deepEqual(retrySelection({ scope: { type: "CHANGE_SETS", changeSetIds: ["b", "a"] }, changeSets: [{ id: "a", role: "TARGET" }] }), ["b", "a"]);
        assert.deepEqual(retrySelection({ scope: { type: "THIS_WEEK" }, changeSets: [{ id: "a", role: "TARGET" }, { id: "c", role: "SUPPORTING" }] }), ["a"]);
    });
});
