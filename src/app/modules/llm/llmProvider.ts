import "dotenv/config";
import { readLlmSettings } from "../../../config/environment.js";
import { CloudflareClient } from "./CloudflareClient.js";
import { GeminiClient } from "./GeminiClient.js";
import type { LlmClient } from "./LlmClient.js";

/** The one place that picks a provider. It never falls back to the other one, so code is only sent where configured. */
export function createLlmClient(environment: NodeJS.ProcessEnv = process.env): LlmClient {
    const settings = readLlmSettings(environment);
    return settings.provider === "cloudflare" ? new CloudflareClient(settings.cloudflare) : new GeminiClient();
}

export const llmClient = createLlmClient();
