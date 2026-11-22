import { z } from "zod";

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
