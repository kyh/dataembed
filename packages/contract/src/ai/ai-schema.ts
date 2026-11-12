import { z } from "zod";

import { DEFAULT_KEY_SCOPE, scopeSchema } from "../access";

export const AI_SETTINGS_LOCATION = "Settings → AI & agents";

const keyFields = {
  createdAt: z.string(),
  createdByName: z.string().nullable(),
  id: z.string(),
  issuedByName: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  name: z.string(),
  /** The full token is shown once, at creation. */
  prefix: z.string(),
};

const expiresAt = z.string().nullable().describe("Null: it never expires");

/** Null when its stored scope names no level. */
const lastScope = scopeSchema.nullable();

/** Derived on every read, from the clock and the creator's standing: never stored. */
export const apiKeySchema = z.discriminatedUnion("status", [
  z.object({ ...keyFields, expiresAt, scope: scopeSchema, status: z.literal("active") }),
  z.object({
    ...keyFields,
    expiresAt,
    reason: z.literal("creator_suspended").describe("It acts again once the suspension ends"),
    scope: scopeSchema,
    status: z.literal("paused"),
  }),
  z.object({
    ...keyFields,
    reason: z.enum(["creator_left", "no_scope"]).describe("It never acts again"),
    scope: lastScope,
    status: z.literal("dead"),
  }),
  z.object({ ...keyFields, expiresAt: z.string(), scope: lastScope, status: z.literal("expired") }),
  z.object({ ...keyFields, revokedAt: z.string(), scope: lastScope, status: z.literal("revoked") }),
]);
export type ApiKey = z.infer<typeof apiKeySchema>;
export type ApiKeyStatus = ApiKey["status"];

/**
 * Active, or paused until its creator's suspension ends: it counts toward the limit, wins a name,
 * and revoking it changes something. The rest never act again.
 */
export const isLiveKey = (status: ApiKeyStatus): boolean => {
  switch (status) {
    case "active":
    case "paused": {
      return true;
    }
    case "dead":
    case "expired":
    case "revoked": {
      return false;
    }
    default: {
      return status satisfies never;
    }
  }
};

export const createdApiKeySchema = z.object({ apiKey: apiKeySchema, token: z.string() });
export type CreatedApiKey = z.infer<typeof createdApiKeySchema>;

export const createApiKeyInput = z.object({
  expiresInDays: z.number().int().min(1).max(365).optional(),
  name: z.string().trim().min(1).max(80).describe("Shown on every change the key makes"),
  scope: scopeSchema
    .default(DEFAULT_KEY_SCOPE)
    .describe(
      "What the key may do: read, write (read and change records, objects, fields, views and layouts) or admin",
    ),
});
export type CreateApiKeyInput = z.infer<typeof createApiKeyInput>;

export const apiKeyRefInput = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .describe("The key's name (or its id, when two of the workspace's keys share a name)"),
});

export const agentModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  pricing: z
    .object({ input: z.number(), output: z.number() })
    .nullable()
    .describe("USD per million tokens"),
  searches: z.boolean().describe("Whether it can search the web"),
});
export type AgentModel = z.infer<typeof agentModelSchema>;

export const agentModelChoiceSchema = z.object({
  defaultModel: z.string(),
  model: z.string().nullable(),
});
export type AgentModelChoice = z.infer<typeof agentModelChoiceSchema>;

export const agentModelsSchema = agentModelChoiceSchema.extend({
  models: z.array(agentModelSchema),
  unavailable: z.string().nullable(),
});
export type AgentModels = z.infer<typeof agentModelsSchema>;

export const setAgentModelInput = z.object({
  model: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .nullable()
    .describe("An id ai_models lists; null: the default"),
});
