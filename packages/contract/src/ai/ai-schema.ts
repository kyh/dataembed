import { z } from "zod";

import { AGENT_SESSION_KINDS } from "../agent/agent-schema.ts";

export const AI_SETTINGS_LOCATION = "Settings → AI & agents";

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
