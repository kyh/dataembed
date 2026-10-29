import type { AiProvider } from "@repo/contract/ai/ai-schema";
import { storedModelId } from "@repo/contract/ai/ai-schema";

/** What the model picker offers: models to start from, and which ids each provider takes. */

/**
 * Models to offer per provider; any other id works too. AI Gateway ids are `vendor/model`, BYO
 * keys take the provider's own id.
 */
export const MODEL_SUGGESTIONS: Record<AiProvider, readonly string[]> = {
  anthropic: ["claude-sonnet-5", "claude-haiku-5"],
  gateway: ["anthropic/claude-sonnet-5", "anthropic/claude-haiku-5", "openai/gpt-5"],
  openai: ["gpt-5", "gpt-5.4-mini"],
};

/** Whether the server takes a model id for the provider (the contract's `storedModelId`). */
export const modelFitsProvider = (provider: AiProvider, model: string) =>
  storedModelId(provider, model.trim()).ok;
