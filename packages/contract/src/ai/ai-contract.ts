import { openapi } from "@orpc/openapi";

import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
import {
  agentModelChoiceSchema,
  agentModelsSchema,
  aiUsageSchema,
  setAgentModelInput,
} from "./ai-schema.ts";

/** The model every agent session of the workspace runs on (the copilot's and every job's), and its editor assists but completion. */
export const aiContract = {
  models: workspaceBase
    .meta(
      openapi({
        description:
          "The model the workspace's agents run on (model; null runs defaultModel), the models the AI Gateway serves, and why it can't list them, if it can't.",
        summary: "List the agents' models",
      }),
      access(AGENT_READ),
    )
    .output(agentModelsSchema),

  usage: workspaceBase
    .meta(
      openapi({
        description:
          "AI spend in cents this calendar month (UTC), by when it was spent and by feature: threads, fills, imports, automation runs, and the SQL console's completions, edits and fixes and Ask AI filters, one model call each.",
        summary: "AI use this month",
      }),
      access(AGENT_READ),
    )
    .output(aiUsageSchema),

  setModel: workspaceBase
    .meta(
      openapi({
        description:
          "Sets the model the workspace's agents (the copilot and jobs) run on from their next step, and the SQL console's edits and fixes and Ask AI filters; null: the default. Budgets stay in dollars.",
        summary: "Choose the agents' model",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["ai"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(setAgentModelInput)
    .output(agentModelChoiceSchema),
};
