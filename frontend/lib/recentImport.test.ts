import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { IMPORT_WINDOW_MS, importWindowEnd, notYetLine, rememberInstall } from "./recentImport.js";

const minute = 60_000;
function store() {
    const values = new Map<string, string>();
    return {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => void values.set(key, value),
        removeItem: (key: string) => void values.delete(key),
    };
}

describe("whether recent work may still be on its way in", () => {
    it("says no for someone who didn't just install, however quiet their week", () => {
        assert.equal(importWindowEnd(store(), "u", true, 0), null);
    });

    it("opens a short window at the first load with repositories, which reloads don't extend", () => {
        const tab = store();
        rememberInstall(tab, "u", 0);
        const end = importWindowEnd(tab, "u", true, 3 * minute);
        assert.equal(end, 3 * minute + IMPORT_WINDOW_MS);
        assert.equal(importWindowEnd(tab, "u", true, 4 * minute), end);
        // Past the window they still count as just connected, until 15 minutes after coming back.
        assert.equal(importWindowEnd(tab, "u", true, end! + minute), end);
        assert.equal(importWindowEnd(tab, "u", true, 18 * minute), null);
        assert.equal(importWindowEnd(tab, "u", true, 5 * minute), null);
    });

    it("waits while there are no repositories, as after going back without installing", () => {
        const tab = store();
        rememberInstall(tab, "u", 0);
        assert.equal(importWindowEnd(tab, "u", false, minute), null);
        assert.equal(importWindowEnd(tab, "u", true, 2 * minute), 2 * minute + IMPORT_WINDOW_MS);
    });

    it("forgets an install that never came back, and one by another user", () => {
        const late = store();
        rememberInstall(late, "u", 0);
        assert.equal(importWindowEnd(late, "u", true, 16 * minute), null);
        const shared = store();
        rememberInstall(shared, "u", 0);
        assert.equal(importWindowEnd(shared, "someone-else", true, minute), null);
        assert.equal(importWindowEnd(shared, "u", true, minute), null);
    });

    it("never says nothing was pushed when it can't know", () => {
        assert.equal(notYetLine("this week"), "No work from this week yet. If you just connected this repository, check back in a few minutes.");
    });

    it("ignores a value it can't read", () => {
        const tab = store();
        tab.setItem("creatifact:installing", "{oops");
        assert.equal(importWindowEnd(tab, "u", true, 0), null);
    });
});
