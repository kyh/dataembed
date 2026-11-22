import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access";
import { workspaceBase } from "../base";
import {
  agentModelChoiceSchema,
  agentModelsSchema,
  aiUsageSchema,
  apiKeyRefInput,
  apiKeySchema,
  createApiKeyInput,
  createdApiKeySchema,
  setAgentModelInput,
} from "./ai-schema";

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

export const apiKeyContract = {
  create: workspaceBase
    .meta(
      openapi({
        description:
          "Creates a workspace API key for an external agent or script. It acts for this call's person, with their role; one made with a key or an app's grant is revoked with it, and with a key expires no later. The token is returned once and can't be read again: store it now.",
        summary: "Create an API key",
      }),
      access({
        callers: "agents",
        invalidates: ["apiKeys"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(createApiKeyInput)
    .output(createdApiKeySchema),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's API keys: name, prefix (never the token), scope, status (active; dead once its creator leaves; expired; revoked), creator, issuer (key, app or agent), and last use.",
        summary: "List API keys",
      }),
      access({
        callers: "agents",
        kind: "read",
        scope: "admin",
      }),
    )
    .output(z.object({ apiKeys: z.array(apiKeySchema) })),

  revoke: workspaceBase
    .meta(
      openapi({
        description:
          "Revokes an active API key at once, with every key issued through it; any other is returned as it is. Name it as api_keys_list shows it.",
        summary: "Revoke an API key",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: ["apiKeys"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(apiKeyRefInput)
    .output(z.object({ apiKey: apiKeySchema })),
};
