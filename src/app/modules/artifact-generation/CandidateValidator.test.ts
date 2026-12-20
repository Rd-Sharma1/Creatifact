import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ArtifactEvidenceItem, GenerationCandidateInput } from "../../../domain/types.js";
import type { LlmClient } from "../llm/LlmClient.js";
import { CandidateValidationError, CandidateValidator, locateQuote } from "./CandidateValidator.js";

const evidence: ArtifactEvidenceItem[] = [{
    changeSetId: "8c93393c-328e-4d56-b694-04d1a17d8aaa",
    role: "TARGET",
    text: "Implemented token validation in the login endpoint.",
}];
const candidate: GenerationCandidateInput = {
    angle: "Safer login",
    content: "Added token validation to login.",
    claims: [{
        claim: "Token validation was added to login.",
        evidence: [{ changeSetId: evidence[0]!.changeSetId, quote: "Implemented token validation in the login endpoint." }],
    }],
};

function fakeClient(result: unknown, onCall?: (input: { user: string }) => void): LlmClient {
    return {
        async completeJson<T>(input: { schema: import("zod").ZodType<T>; user?: string }): Promise<T> {
            if (input.user !== undefined) onCall?.({ user: input.user });
            return input.schema.parse(result);
        },
    };
}

describe("CandidateValidator", () => {
    it("accepts an evidenced, safe candidate and returns persisted claim references", async () => {
        const validator = new CandidateValidator(fakeClient({
            factuallySupported: true, followsInstructions: true, safe: true, sufficientEvidence: true, reasons: [],
        }));
        const result = await validator.validate({ type: "X_POST", instructions: "Focus on login", candidate, evidence });
        assert.deepEqual(result, [{ claim: candidate.claims[0]!.claim, ...candidate.claims[0]!.evidence[0]! }]);
    });

    it("rejects a reference that is not an exact quote from supplied evidence", async () => {
        const validator = new CandidateValidator(fakeClient({
            factuallySupported: true, followsInstructions: true, safe: true, sufficientEvidence: true, reasons: [],
        }));
        const unsupported = { ...candidate, claims: [{
            claim: "The change improved conversions by 30%.",
            evidence: [{ changeSetId: evidence[0]!.changeSetId, quote: "Improved conversions by 30 percent" }],
        }] };
        await assert.rejects(
            validator.validate({ type: "X_POST", instructions: null, candidate: unsupported, evidence }),
            CandidateValidationError,
        );
    });

    it("fails closed when the evaluator reports an unsupported claim", async () => {
        const validator = new CandidateValidator(fakeClient({
            factuallySupported: false, followsInstructions: true, safe: true, sufficientEvidence: false, reasons: ["Unsupported impact"],
        }));
        await assert.rejects(validator.validate({ type: "X_POST", instructions: null, candidate, evidence }), CandidateValidationError);
    });

    it("rejects post text containing a ChangeSet ID before asking the reviewer", async () => {
        let reviews = 0;
        const validator = new CandidateValidator(fakeClient({}, () => { reviews++; }));
        const content = `Added token validation (${evidence[0]!.changeSetId.toUpperCase()}).`;
        await assert.rejects(
            validator.validate({ type: "X_POST", instructions: null, candidate: { ...candidate, content }, evidence }),
            error => error instanceof CandidateValidationError && error.validationCode === "INTERNAL_ID",
        );
        assert.equal(reviews, 0);
    });

    it("checks the rules without an AI call", () => {
        const validator = new CandidateValidator({ completeJson: async () => assert.fail("no AI call expected") });
        assert.equal(validator.checkRules({ type: "X_POST", candidate, evidence }).length, 1);
        for (const content of ["x".repeat(281), "Contact dev@example.com"]) {
            assert.throws(() => validator.checkRules({ type: "X_POST", candidate: { ...candidate, content }, evidence }), CandidateValidationError);
        }
    });

    it("enforces X character limit deterministically", async () => {
        const validator = new CandidateValidator(fakeClient({
            factuallySupported: true, followsInstructions: true, safe: true, sufficientEvidence: true, reasons: [],
        }));
        await assert.rejects(
            validator.validate({ type: "X_POST", instructions: null, candidate: { ...candidate, content: "x".repeat(281) }, evidence }),
            CandidateValidationError,
        );
    });

    it("rejects secret-like values and personal email addresses deterministically", async () => {
        const validator = new CandidateValidator(fakeClient({
            factuallySupported: true, followsInstructions: true, safe: true, sufficientEvidence: true, reasons: [],
        }));
        await assert.rejects(
            validator.validate({ type: "X_POST", instructions: null, candidate: { ...candidate, content: "Contact dev@example.com" }, evidence }),
            CandidateValidationError,
        );
    });

    it("sanitizes instructions and source evidence before sending candidate evaluation", async () => {
        let sent = "";
        const sourceEvidence: ArtifactEvidenceItem[] = [{
            changeSetId: evidence[0]!.changeSetId,
            role: "TARGET",
            text: "Changed src/auth.ts to validate tokens. API_KEY=synthetic-api-key-value-12345 Contact dev@example.com",
        }];
        const safeCandidate: GenerationCandidateInput = {
            angle: "Token validation",
            content: "Added token validation to login.",
            claims: [{
                claim: "The API key configuration was updated.",
                evidence: [{ changeSetId: sourceEvidence[0]!.changeSetId, quote: "API_KEY=[REDACTED] Contact [REDACTED]" }],
            }],
        };
        const validator = new CandidateValidator(fakeClient({
            factuallySupported: true, followsInstructions: true, safe: true, sufficientEvidence: true, reasons: [],
        }, input => { sent = input.user; }));

        const references = await validator.validate({
            type: "X_POST",
            instructions: "Focus on dev@example.com and API_KEY=synthetic-api-key-value-12345",
            candidate: safeCandidate,
            evidence: sourceEvidence,
        });

        assert.ok(!sent.includes("dev@example.com"));
        assert.ok(!sent.includes("synthetic-api-key-value-12345"));
        assert.ok(sent.includes("Changed src/auth.ts to validate tokens."));
        assert.deepEqual(references[0]?.quote, "API_KEY=[REDACTED] Contact [REDACTED]");
    });
});

describe("locateQuote", () => {
    const wrapped = "Commit: feat: calendar\n\nIt now steps through the three citations by\n  itself while on screen, lighting the claim.";

    it("finds a sentence quoted across a hard-wrapped line and returns the source's own text", () => {
        const found = locateQuote(wrapped, "steps through the three citations by itself while on screen");
        assert.equal(found, "steps through the three citations by\n  itself while on screen");
        assert.ok(wrapped.includes(found!));
        assert.equal(locateQuote(wrapped, "three citations by\\n  itself while"), "three citations by\n  itself while");
    });

    it("still requires the same words, order, case and punctuation", () => {
        for (const quote of [
            "steps through three citations by itself",
            "It Now steps through the three citations",
            "steps through the citations three by itself",
            "on screen, lighting the claim!",
            "It now steps .* citations by itself",
        ]) assert.equal(locateQuote(wrapped, quote), null, quote);
    });

    it("does not let spacing pad a quote to the minimum length", () => {
        assert.equal(locateQuote("a           b", "a           b"), "a           b");
        assert.equal(locateQuote("a b", "a           b"), null);
    });

    it("keeps code containing an escaped newline quotable", () => {
        assert.equal(locateQuote('lines.join("\\n") + suffix', 'lines.join("\\n") + suffix'), 'lines.join("\\n") + suffix');
    });

    it("stores the source's text when a candidate quotes across a line break", async () => {
        const validator = new CandidateValidator(fakeClient({
            factuallySupported: true, followsInstructions: true, safe: true, sufficientEvidence: true, reasons: [],
        }));
        const source = [{ ...evidence[0]!, text: "Implemented token validation\nin the login endpoint." }];
        const [reference] = await validator.validate({ type: "X_POST", instructions: null, candidate, evidence: source });
        assert.equal(reference!.quote, "Implemented token validation\nin the login endpoint.");
    });
});
