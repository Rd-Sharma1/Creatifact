import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { willRetryGeneration } from "./ArtifactGenerationRetryService.js";

const now = new Date("2026-12-20T12:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const failed = { status: "FAILED" as const, generationRetryExhaustedAt: null, updatedAt: minutesAgo(1) };

describe("willRetryGeneration", () => {
    it("is true throughout the longest wait before a requeue", () => {
        assert.equal(willRetryGeneration(failed, now), true);
        assert.equal(willRetryGeneration({ ...failed, updatedAt: minutesAgo(16) }, now), true);
    });

    it("is false once retries are exhausted, or when a failure is too old to still be waiting", () => {
        assert.equal(willRetryGeneration({ ...failed, generationRetryExhaustedAt: now }, now), false);
        assert.equal(willRetryGeneration({ ...failed, updatedAt: minutesAgo(31) }, now), false);
    });

    it("is false for every other status", () => {
        for (const status of ["PENDING", "GENERATING", "COMPLETED"] as const) {
            assert.equal(willRetryGeneration({ ...failed, status }, now), false, status);
        }
    });
});
