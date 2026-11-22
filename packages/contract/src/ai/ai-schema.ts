import { z } from "zod";

import { DEFAULT_KEY_SCOPE, scopeSchema } from "../access";
import { AGENT_SESSION_KINDS } from "../agent/agent-schema";

export const AI_SETTINGS_LOCATION = "Settings → AI & agents";

const keyFields = {
  createdAt: z.string(),
  createdByName: z.string().nullable(),
  id: z.string(),
  issuedByName: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  name: z.string(),
  prefix: z.string(),
  scope: scopeSchema,
};

const expiresAt = z.string().nullable().describe("Null: it never expires");

/** Derived on every read, from the clock and the creator's standing: never stored. */
export const apiKeySchema = z.discriminatedUnion("status", [
  z.object({ ...keyFields, expiresAt, status: z.literal("active") }),
  z.object({
    ...keyFields,
    reason: z.literal("creator_left").describe("It never acts again"),
    status: z.literal("dead"),
  }),
  z.object({ ...keyFields, expiresAt: z.string(), status: z.literal("expired") }),
  z.object({ ...keyFields, revokedAt: z.string(), status: z.literal("revoked") }),
]);

export type ApiKey = z.infer<typeof apiKeySchema>;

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

const agentModelSchema = z.object({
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

export const agentModelsSchema = agentModelChoiceSchema.extend({
  models: z.array(agentModelSchema),
  unavailable: z.string().nullable(),
});

export const setAgentModelInput = z.object({
  model: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .nullable()
    .describe("An id ai_models lists; null: the default"),
});

/** What AI is spent on besides agent sessions: one model call each, from an editor. */
export const ONE_SHOT_AI_FEATURES = ["sql_complete", "sql_edit", "sql_fix", "filter"] as const;

export type OneShotAiFeature = (typeof ONE_SHOT_AI_FEATURES)[number];

export const AI_FEATURES = [...AGENT_SESSION_KINDS, ...ONE_SHOT_AI_FEATURES] as const;

export const aiUsageSchema = z.object({
  byFeature: z.array(
    z.object({
      costCents: z.number().int().nonnegative(),
      feature: z.enum(AI_FEATURES),
      uses: z.number().int().nonnegative().describe("Sessions for an agent's feature, else calls"),
    }),
  ),
  from: z.string(),
  totalCents: z.number().int().nonnegative(),
});

export type AiUsage = z.infer<typeof aiUsageSchema>;
