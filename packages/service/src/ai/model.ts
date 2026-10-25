/**
 * The workspace model factory: one function every AI caller uses (plugin contexts, the copilot's
 * per-step model, settings tests). It resolves `ai_settings` to a live `LanguageModel` — the AI
 * Gateway (deployment key or Vercel OIDC) or the workspace's own Anthropic/OpenAI key — or null
 * when nothing can serve calls, so features can say "AI is not configured" instead of failing.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import type { AiProvider } from "@repo/contract/ai/ai-schema";
import type { LanguageModel } from "ai";
import { createGateway } from "ai";

import { env } from "../env";
import type { AiConfig } from "./ai-config";
import { aiUnavailableReason, loadAiConfig } from "./ai-config";

export interface WorkspaceModel {
  model: LanguageModel;
  /** As configured: `vendor/model` on the gateway, provider-native for BYO keys. */
  modelId: string;
  provider: AiProvider;
}

/** The model for a configuration, or null when it can't serve calls. */
export const modelForConfig = (config: AiConfig): WorkspaceModel | null => {
  if (aiUnavailableReason(config) !== null) {
    return null;
  }
  const { model: modelId, provider } = config;
  if (provider === "gateway") {
    // Without an explicit key the gateway provider authenticates with Vercel's OIDC token.
    const gateway = createGateway({ apiKey: env.AI_GATEWAY_API_KEY });
    return { model: gateway(modelId), modelId, provider };
  }
  if (!config.apiKey) {
    return null;
  }
  const model =
    provider === "anthropic"
      ? createAnthropic({ apiKey: config.apiKey })(modelId)
      : createOpenAI({ apiKey: config.apiKey })(modelId);
  return { model, modelId, provider };
};

/**
 * The workspace's model, resolved from its AI settings on every call (settings changes apply to
 * the next call), or null when AI isn't configured.
 */
export const getWorkspaceModel = async (organizationId: string) =>
  modelForConfig(await loadAiConfig(organizationId));
