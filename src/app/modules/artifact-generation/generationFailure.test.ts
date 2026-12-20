import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigurationError, ConflictError, DependencyUnavailableError, DomainValidationError, NotFoundError, UpstreamProviderError } from "../../common/errors.js";
import { CandidateValidationError } from "./CandidateValidator.js";
import { isTransientGenerationFailure } from "./generationFailure.js";

describe("isTransientGenerationFailure", () => {
    it("retries failures that can clear up on their own", () => {
        for (const status of [undefined, 408, 429, 500, 502, 503]) {
            assert.equal(isTransientGenerationFailure(new UpstreamProviderError("Gemini", status), 1), true, String(status));
        }
        assert.equal(isTransientGenerationFailure(new DependencyUnavailableError("database"), 1), true);
        assert.equal(isTransientGenerationFailure(new Error("connection reset"), 1), true);
    });

    it("does not retry failures that would repeat", () => {
        for (const error of [
            ...[400, 401, 402, 403, 404].map(status => new UpstreamProviderError("Gemini", status)),
            new CandidateValidationError("NO_VALID_CANDIDATE", "No valid candidate"),
            new DomainValidationError("INVALID_GENERATOR_RESULT", "Invalid result"),
            new ConfigurationError(),
            new NotFoundError(),
            new ConflictError(),
        ]) assert.equal(isTransientGenerationFailure(error), false, error.message);
    });

    it("gives unusable provider output one more try", () => {
        const unusableOutput = new UpstreamProviderError("Gemini", 200);
        assert.equal(isTransientGenerationFailure(unusableOutput, 0), true);
        assert.equal(isTransientGenerationFailure(unusableOutput, 1), false);
    });
});
