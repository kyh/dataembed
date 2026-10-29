import { z } from "zod";

import type { Scope } from "../access";
import { scopeSchema } from "../access";
import { jsonObjectSchema } from "../crm/value-schema";

/**
 * Where model calls go. `gateway` is the Vercel AI Gateway (deployment key or OIDC);
 * `anthropic` / `openai` use the workspace's own API key.
 */
export const AI_PROVIDERS = ["gateway", "anthropic", "openai"] as const;
export const aiProviderSchema = z.enum(AI_PROVIDERS);
export type AiProvider = z.infer<typeof aiProviderSchema>;

/** Each provider by name, wherever one is shown or named in a message. */
export const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
  anthropic: "Anthropic",
  gateway: "AI Gateway",
  openai: "OpenAI",
};

/**
 * Where a workspace's AI is set up (its model and provider key) and agents are connected (API
 * keys, connected apps), as messages name it.
 */
export const AI_SETTINGS_LOCATION = "Settings → AI & agents";

/**
 * What a person reads when the AI Gateway refuses the deployment's credentials: those are the
 * deployment's (`AI_GATEWAY_API_KEY`), not a setting, so it names both ways out.
 */
export const REJECTED_GATEWAY_CREDENTIALS = `The AI Gateway rejected this deployment's credentials. Ask whoever runs dataembed to check AI_GATEWAY_API_KEY, or add your own Anthropic or OpenAI key in ${AI_SETTINGS_LOCATION}.`;

const GATEWAY_MODEL_ID = /^[^/\s]+\/[^/\s]+$/u;

/**
 * The model id as stored for `provider`, or why it can't be: AI Gateway ids are `vendor/model`;
 * a BYO id is the provider's own, or written in gateway form for that same vendor
 * (`anthropic/claude-…` with Anthropic), which becomes the native id.
 */
export const storedModelId = (
  provider: AiProvider,
  model: string,
): { modelId: string; ok: true } | { message: string; ok: false } => {
  if (provider === "gateway") {
    return GATEWAY_MODEL_ID.test(model)
      ? { modelId: model, ok: true }
      : {
          message:
            'AI Gateway model ids look like "vendor/model", e.g. "anthropic/claude-sonnet-5".',
          ok: false,
        };
  }
  const native = model.startsWith(`${provider}/`) ? model.slice(provider.length + 1) : model;
  return native.length === 0 || native.includes("/")
    ? { message: `Use the ${provider} model id itself, without a vendor prefix.`, ok: false }
    : { modelId: native, ok: true };
};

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

const modelSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .describe('The model id: "vendor/model" for the AI Gateway, the provider\'s own id otherwise');

/**
 * The provider and model. Switching to another provider drops the stored key (a key belongs to
 * the provider it was entered for); a key is set with `setApiKey`.
 */
export const updateAiSettingsInput = z.object({ model: modelSchema, provider: aiProviderSchema });
export type UpdateAiSettingsInput = z.infer<typeof updateAiSettingsInput>;

/**
 * The workspace's own Anthropic or OpenAI key, with the provider and model it serves: tested with
 * that model first, then stored together. `null` clears the stored key.
 */
export const setAiApiKeyInput = z.object({
  apiKey: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .nullable()
    .meta({ writeOnly: true })
    .describe("The provider's API key (write-only); null clears the stored key"),
  model: modelSchema,
  provider: aiProviderSchema,
});
export type SetAiApiKeyInput = z.infer<typeof setAiApiKeyInput>;

/**
 * Tests a model call with the stored key: the stored provider and model unless others are given
 * (another provider is tested without a key). Nothing is saved.
 */
export const testAiSettingsInput = z.object({
  model: modelSchema.optional(),
  provider: aiProviderSchema.optional(),
});
export type TestAiSettingsInput = z.infer<typeof testAiSettingsInput>;

export interface ApiKey {
  createdAt: string;
  createdByName: string | null;
  expiresAt: string | null;
  id: string;
  lastUsedAt: string | null;
  name: string;
  /** Display prefix, e.g. `de_7f3a…`. The full token is shown once, at creation. */
  prefix: string;
  /** The key or connected app that created this key, when an agent made it ("Issued by"). */
  issuedByName: string | null;
  revokedAt: string | null;
  scopes: Scope[];
}

export const createApiKeyInput = z.object({
  expiresInDays: z.number().int().min(1).max(365).optional(),
  /** Shown on every write the key makes ("Claude Code updated Acme"). */
  name: z.string().trim().min(1).max(80).describe("Shown on every change the key makes"),
  scopes: z
    .array(scopeSchema)
    .min(1)
    .describe("What the key may do; never more than you (or this credential) may"),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeyInput>;

/** An API key of the workspace, as `apiKeys.revoke` names it. */
export const apiKeyRefInput = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("The key's name (or its id, when two of the workspace's keys share a name)"),
});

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
