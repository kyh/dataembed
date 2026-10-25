/**
 * A workspace's model configuration as stored in `ai_settings`: the provider, the model id and
 * the BYO key (an AES-GCM envelope bound to the workspace). A workspace without a row — one
 * bootstrapped before AI settings existed — gets the defaults: the AI Gateway with
 * `AI_DEFAULT_MODEL`.
 */
import type { AiProvider, AiSettings } from "@repo/contract/ai/ai-schema";
import { db } from "@repo/db/drizzle-client";

import { openSecret, SecretBoxError } from "../crypto/secret-box";
import { env } from "../env";

/** Additional data binding a BYO key envelope to its workspace's settings row. */
export const aiKeyAad = (organizationId: string) => `${organizationId}:ai_settings`;

/** `none`: no key stored; `unreadable`: stored, but sealed with a key no longer configured. */
export type ApiKeyState = "none" | "set" | "unreadable";

export interface AiConfig {
  apiKey: string | null;
  apiKeyState: ApiKeyState;
  gatewayAvailable: boolean;
  model: string;
  provider: AiProvider;
}

const PROVIDER_NAMES: Record<AiProvider, string> = {
  anthropic: "Anthropic",
  gateway: "AI Gateway",
  openai: "OpenAI",
};

/** The deployment can reach the AI Gateway: an explicit key, or Vercel's OIDC token. */
export const isGatewayAvailable = () =>
  Boolean(env.AI_GATEWAY_API_KEY) || Boolean(process.env.VERCEL);

const openKey = (organizationId: string, envelope: string | null) => {
  if (!envelope) {
    return { apiKey: null, apiKeyState: "none" as const };
  }
  try {
    return { apiKey: openSecret(envelope, aiKeyAad(organizationId)), apiKeyState: "set" as const };
  } catch (error) {
    if (error instanceof SecretBoxError) {
      return { apiKey: null, apiKeyState: "unreadable" as const };
    }
    throw error;
  }
};

/** The workspace's stored configuration, decrypted, with defaults for a missing row. */
export const loadAiConfig = async (organizationId: string): Promise<AiConfig> => {
  const row = await db.query.aiSettings.findFirst({ where: { organizationId } });
  return {
    ...openKey(organizationId, row?.secret ?? null),
    gatewayAvailable: isGatewayAvailable(),
    model: row?.model ?? env.AI_DEFAULT_MODEL,
    provider: row?.provider ?? "gateway",
  };
};

/** Why model calls can't run with this configuration, or null when they can. */
export const aiUnavailableReason = (config: AiConfig): string | null => {
  if (config.provider === "gateway") {
    return config.gatewayAvailable
      ? null
      : "AI is not configured: this deployment has no AI Gateway key. Add your own Anthropic or OpenAI key in Settings → AI & agents.";
  }
  const name = PROVIDER_NAMES[config.provider];
  if (config.apiKeyState === "unreadable") {
    return `The stored ${name} API key can't be read anymore (the encryption key changed). Enter it again in Settings → AI & agents.`;
  }
  return config.apiKeyState === "set"
    ? null
    : `AI is not configured: add your ${name} API key in Settings → AI & agents.`;
};

/** The settings DTO: never the key itself, only whether one is stored. */
export const toAiSettings = (config: AiConfig): AiSettings => {
  const statusMessage = aiUnavailableReason(config);
  return {
    gatewayAvailable: config.gatewayAvailable,
    hasApiKey: config.apiKeyState !== "none",
    model: config.model,
    provider: config.provider,
    ready: statusMessage === null,
    statusMessage,
  };
};
