import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { artifactRequestCreateSchema } from "./schema.js";

const base = { repositoryId: "8c93393c-328e-4d56-b694-04d1a17d8aaa", artifactTypes: ["X_POST"] };

describe("artifactRequestCreateSchema", () => {
    it("accepts omitted scope for server-side inference", () => {
        assert.equal(artifactRequestCreateSchema.safeParse(base).success, true);
    });

    it("rejects invalid date ranges and duplicate artifact types", () => {
        assert.equal(artifactRequestCreateSchema.safeParse({
            ...base, scope: { type: "DATE_RANGE", from: "2026-10-13", to: "2026-10-12" },
        }).success, false);
        assert.equal(artifactRequestCreateSchema.safeParse({
            ...base, artifactTypes: ["X_POST", "X_POST"], scope: { type: "LATEST" },
        }).success, false);
    });

    it("accepts a CHANGE_SETS scope of 1–200 unique ids and rejects anything else", () => {
        const ids = Array.from({ length: 201 }, (_, index) => `8c93393c-328e-4d56-b694-${String(index).padStart(12, "0")}`);
        const accepts = (scope: unknown) => artifactRequestCreateSchema.safeParse({ ...base, scope }).success;

        assert.equal(accepts({ type: "CHANGE_SETS", changeSetIds: ids.slice(0, 1) }), true);
        assert.equal(accepts({ type: "CHANGE_SETS", changeSetIds: ids.slice(0, 200) }), true);
        assert.equal(accepts({ type: "CHANGE_SETS", changeSetIds: ids }), false);
        assert.equal(accepts({ type: "CHANGE_SETS", changeSetIds: [] }), false);
        assert.equal(accepts({ type: "CHANGE_SETS", changeSetIds: [ids[0], ids[0]] }), false);
        assert.equal(accepts({ type: "CHANGE_SETS", changeSetIds: ["not-a-uuid"] }), false);
        assert.equal(accepts({ type: "CHANGE_SETS" }), false);
    });

    it("accepts an optional supported timeZone", () => {
        assert.equal(artifactRequestCreateSchema.parse({ ...base, timeZone: "Asia/Kolkata" }).timeZone, "Asia/Kolkata");
        assert.equal(artifactRequestCreateSchema.parse(base).timeZone, undefined);
        assert.equal(artifactRequestCreateSchema.safeParse({ ...base, timeZone: "Mars/Olympus" }).success, false);
    });
});
