import { openapi } from "@orpc/openapi";

import { access, AGENT_READ } from "../access";
import { workspaceBase } from "../base";
import { agentModelChoiceSchema, agentModelsSchema, setAgentModelInput } from "./ai-schema";

/** The model every agent session of the workspace runs on: the copilot's and every job's. */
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

  setModel: workspaceBase
    .meta(
      openapi({
        description:
          "Sets the model the workspace's agents (the copilot and jobs) run on from their next step; null: the default. Budgets stay in dollars.",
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
