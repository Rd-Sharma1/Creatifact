import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ArtifactCandidate } from "./api.js";
import { arrangeProofs, characterCount, defaultRepositoryId, greeting, groupByOwner, requestPhase, roman, scopePhrase, scopeTitle } from "./presentation.js";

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
