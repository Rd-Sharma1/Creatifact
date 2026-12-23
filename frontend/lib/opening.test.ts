import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openingFor, openingRange } from "./opening.js";

const repositories = [{ id: "a" }, { id: "b" }, { id: "c" }];
const today = "2026-12-23"; // a Wednesday; the week starts on the 21st
const summary = (last: Record<string, string>) => ({ repositories: repositories.map(({ id }) => ({ id, moments: last[id] ? 1 : 0, commits: 0, lastActivityAt: last[id] ?? null })) });
const open = (last: Record<string, string>, choice: { rememberedId?: string; shownId?: string } = {}, timeZone = "UTC") =>
    openingFor(repositories, summary(last), { rememberedId: choice.rememberedId ?? null, shownId: choice.shownId }, today, timeZone);

describe("where compose opens", () => {
    it("asks about last week and this week together", () => {
        assert.deepEqual(openingRange(today), { from: "2026-12-14", to: "2026-12-23" });
    });

    it("opens the repository with the newest work", () => {
        assert.deepEqual(open({ b: "2026-12-21T10:00:00Z", c: "2026-12-22T10:00:00Z" }), { repositoryId: "c", week: "THIS_WEEK" });
    });

    it("opens last week when that is where the work is", () => {
        assert.deepEqual(open({ b: "2026-12-18T10:00:00Z" }), { repositoryId: "b", week: "LAST_WEEK" });
    });

    it("tells the weeks apart in the user's time zone", () => {
        assert.equal(open({ a: "2026-12-20T20:00:00Z" }).week, "LAST_WEEK");
        assert.equal(open({ a: "2026-12-20T20:00:00Z" }, {}, "Asia/Kolkata").week, "THIS_WEEK");
    });

    it("keeps the repository the user last chose, even when it is quiet", () => {
        assert.deepEqual(open({ c: "2026-12-22T10:00:00Z" }, { rememberedId: "b", shownId: "a" }), { repositoryId: "b", week: "THIS_WEEK" });
        assert.equal(open({ c: "2026-12-22T10:00:00Z" }, { rememberedId: "gone" }).repositoryId, "c");
    });

    it("leaves the one on screen only when it has no work and another does", () => {
        assert.equal(open({ a: "2026-12-21T10:00:00Z", c: "2026-12-22T10:00:00Z" }, { shownId: "a" }).repositoryId, "a");
        assert.equal(open({ c: "2026-12-22T10:00:00Z" }, { shownId: "a" }).repositoryId, "c");
        assert.equal(open({}, { shownId: "b" }).repositoryId, "b");
    });

    it("falls back to the first repository and this week without work or without a summary", () => {
        assert.deepEqual(open({}), { repositoryId: "a", week: "THIS_WEEK" });
        assert.deepEqual(openingFor(repositories, null, { rememberedId: null }, today, "UTC"), { repositoryId: "a", week: "THIS_WEEK" });
        assert.equal(openingFor([], null, { rememberedId: null }, today, "UTC").repositoryId, "");
    });
});
