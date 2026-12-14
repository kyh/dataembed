import { AGENT_READ, agentWrite } from "../access.ts";
import { workspaceProcedure } from "../base.ts";
import {
  agentModelChoiceSchema,
  agentModelsSchema,
  aiUsageSchema,
  setAgentModelInput,
} from "./ai-schema.ts";

/** The model every agent session of the workspace runs on (the copilot's and every job's), and its editor assists but completion. */
export const aiContract = {
  models: workspaceProcedure({
    summary: "List the agents' models",
    description:
      "The model the workspace's agents run on (model; null runs defaultModel), the models the AI Gateway serves, and why it can't list them, if it can't.",
    access: AGENT_READ,
  }).output(agentModelsSchema),

  usage: workspaceProcedure({
    summary: "AI use this month",
    description:
      "AI spend in cents this calendar month (UTC), by when it was spent and by feature: threads, fills, imports, automation runs, and the SQL console's completions, edits and fixes and Ask AI filters, one model call each.",
    access: AGENT_READ,
  }).output(aiUsageSchema),

  setModel: workspaceProcedure({
    summary: "Choose the agents' model",
    description:
      "Sets the model the workspace's agents (the copilot and jobs) run on from their next step, and the SQL console's edits and fixes and Ask AI filters; null: the default. Budgets stay in dollars.",
    access: agentWrite("admin", ["ai"], { idempotent: true }),
  })
    .input(setAgentModelInput)
    .output(agentModelChoiceSchema),
};
