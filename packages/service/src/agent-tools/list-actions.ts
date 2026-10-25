import { z } from "zod";

import { listPluginActions } from "../plugins/runtime";
import { defineAgentTool } from "./agent-tool";
import { objectReference } from "./references";

const listActionsInput = z.object({
  object: objectReference
    .optional()
    .describe(
      "List the actions for this object's records and attributes; omit for workspace-wide actions",
    ),
});

export const listActions = defineAgentTool({
  description:
    "Lists the plugin actions you can run with run_action: for an object (actions on its records or attributes, e.g. computing AI columns) or, without one, workspace-wide actions (e.g. web search). Each comes with its target kind, the JSON Schema of its input, and readOnly (true: it only looks things up and changes nothing). Only enabled, configured plugins are listed.",
  effects: { destructive: false, idempotent: true, openWorld: false, writes: false },
  execute: async (workspace, input) => {
    const actions = await listPluginActions(workspace, {
      forAgents: true,
      object: input.object?.toLowerCase(),
    });
    return {
      actions: actions.map((action) => ({
        actionId: action.id,
        attributeTypes: action.attributeTypes,
        description: action.description,
        input: action.input,
        pluginId: action.pluginId,
        readOnly: action.readOnly,
        target: action.target,
        title: action.title,
      })),
    };
  },
  inputSchema: listActionsInput,
  label: (input) => (input.object ? `List actions for ${input.object}` : "List workspace actions"),
  name: "list_actions",
  scope: "plugins:run",
  title: "List plugin actions",
});
