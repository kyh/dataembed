import { z } from "zod";

import { jsonObjectSchema } from "../crm/value-schema";

/**
 * Where model calls go. `gateway` is the Vercel AI Gateway (deployment key or OIDC);
 * `anthropic` / `openai` use the workspace's own API key.
 */
export const aiProviderSchema = z.enum(["gateway", "anthropic", "openai"]);
export type AiProvider = z.infer<typeof aiProviderSchema>;

export interface AiSettings {
  /** True when the deployment can reach the AI Gateway (AI_GATEWAY_API_KEY or Vercel OIDC). */
  gatewayAvailable: boolean;
  /** True when the workspace stored its own provider key. */
  hasApiKey: boolean;
  /** The model id the workspace uses (provider-native for BYO keys, `vendor/model` for gateway). */
  model: string;
  provider: AiProvider;
  /** False when nothing can serve model calls; AI features explain why instead of failing. */
  ready: boolean;
  statusMessage: string | null;
}

export const updateAiSettingsInput = z.object({
  /** Write-only. `null` clears the stored key; omit to keep it. */
  apiKey: z.string().trim().min(1).max(500).nullable().optional(),
  model: z.string().trim().min(1).max(200),
  provider: aiProviderSchema,
});
export type UpdateAiSettingsInput = z.infer<typeof updateAiSettingsInput>;

/**
 * Settings to test before saving them. Omit `apiKey` to test with the stored key (only when the
 * provider is the stored one). Nothing is saved.
 */
export const testAiSettingsInput = z.object({
  apiKey: z.string().trim().min(1).max(500).optional(),
  model: z.string().trim().min(1).max(200),
  provider: aiProviderSchema,
});
export type TestAiSettingsInput = z.infer<typeof testAiSettingsInput>;

export const API_KEY_SCOPES = [
  "records:read",
  "records:write",
  "schema:read",
  "schema:write",
  "plugins:run",
] as const;
export const apiKeyScopeSchema = z.enum(API_KEY_SCOPES);
export type ApiKeyScope = z.infer<typeof apiKeyScopeSchema>;

export interface ApiKey {
  createdAt: string;
  createdByName: string | null;
  expiresAt: string | null;
  id: string;
  lastUsedAt: string | null;
  name: string;
  /** Display prefix, e.g. `de_7f3a…`. The full token is shown once, at creation. */
  prefix: string;
  revokedAt: string | null;
  scopes: ApiKeyScope[];
}

export const createApiKeyInput = z.object({
  expiresInDays: z.number().int().min(1).max(365).optional(),
  /** Shown on every write the key makes ("Claude Code updated Acme"). */
  name: z.string().trim().min(1).max(80),
  scopes: z.array(apiKeyScopeSchema).min(1),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeyInput>;

export const apiKeyIdInput = z.object({ id: z.uuid() });

export interface AgentThread {
  createdAt: string;
  /** The eve session backing this thread, bound server-side when the thread starts. */
  eveSessionId: string | null;
  id: string;
  title: string;
  updatedAt: string;
}

export const startThreadInput = z.object({
  /** Page context for the first turn (current object, view, selection). Not stored in history. */
  clientContext: jsonObjectSchema.optional(),
  message: z.string().trim().min(1).max(20_000),
});
export type StartThreadInput = z.infer<typeof startThreadInput>;

export const threadIdInput = z.object({ threadId: z.uuid() });

export const renameThreadInput = threadIdInput.extend({
  title: z.string().trim().min(1).max(120),
});

/** A short-lived bearer for `/eve/v1/*`, pinned to one thread and its eve session. */
export interface AgentToken {
  expiresAt: string;
  thread: AgentThread;
  token: string;
}
