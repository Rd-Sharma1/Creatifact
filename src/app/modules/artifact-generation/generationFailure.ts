import { ApplicationError, DependencyUnavailableError, UpstreamProviderError } from "../../common/errors.js";

/**
 * Whether running the same generation again could plausibly succeed. `attempt` is zero-based within one run.
 * Reads only provider-neutral errors, so a new LLM provider just has to raise UpstreamProviderError.
 */
export function isTransientGenerationFailure(error: unknown, attempt = 0): boolean {
    if (error instanceof UpstreamProviderError) {
        const status = error.providerStatus;
        // No status: the request never got an answer (network failure or timeout).
        if (status === undefined) return true;
        // The provider answered, but its output was unusable. That earns one more try, not a full round of retries.
        if (status < 400) return attempt === 0;
        return status === 408 || status === 429 || status >= 500;
    }
    if (error instanceof DependencyUnavailableError) return true;
    // Our own rejections (validation, configuration, not found, conflict) give the same answer every time.
    if (error instanceof ApplicationError) return false;
    return true;
}
