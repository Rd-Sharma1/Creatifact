import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { artifactRequestHistoryQuerySchema, decodeHistoryCursor, encodeHistoryCursor } from "./ArtifactRequestHistoryService.js";

const id = "8c93393c-328e-4d56-b694-04d1a17d8aaa";

describe("artifact request history query", () => {
    it("defaults the limit to 20 and bounds it to 1–50", () => {
        assert.deepEqual(artifactRequestHistoryQuerySchema.parse({}), { limit: 20 });
        assert.equal(artifactRequestHistoryQuerySchema.parse({ limit: "50" }).limit, 50);
        for (const limit of ["0", "51", "2.5", "ten"]) {
            assert.equal(artifactRequestHistoryQuerySchema.safeParse({ limit }).success, false, limit);
        }
    });

    it("round-trips a cursor and keeps microsecond precision", () => {
        const cursor = { createdAtKey: "2026-12-12 15:02:11.123456", id };
        assert.deepEqual(decodeHistoryCursor(encodeHistoryCursor(cursor)), cursor);
        const wholeSecond = { createdAtKey: "2026-12-12 15:02:11", id };
        assert.deepEqual(decodeHistoryCursor(encodeHistoryCursor(wholeSecond)), wholeSecond);
    });

    it("rejects cursors it did not issue", () => {
        const forged = [
            "not base64!",
            Buffer.from("2026-12-12 15:02:11").toString("base64url"),
            Buffer.from(`yesterday|${id}`).toString("base64url"),
            Buffer.from("2026-12-12 15:02:11|not-a-uuid").toString("base64url"),
            Buffer.from(`2026-12-12 15:02:11'); drop table x;--|${id}`).toString("base64url"),
        ];
        for (const cursor of forged) assert.equal(decodeHistoryCursor(cursor), null, cursor);
    });
});
