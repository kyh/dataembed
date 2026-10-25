import type { ActionTarget } from "@repo/contract/plugin/plugin-schema";
import { pluginIdSchema } from "@repo/contract/plugin/plugin-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { z } from "zod";

import { badRequest, forbidden } from "../crm/errors";
import type { PluginRegistry } from "../plugins/registry";
import { getPluginRegistry } from "../plugins/registry";
import { runPluginAction } from "../plugins/runtime";
import { defineAgentTool } from "./agent-tool";
import { compactValue, LIST_TEXT_LIMIT } from "./compact";
import { compactRun } from "./compact-run";
import { openObjectIndex } from "./object-index";
import { attributeReference, objectReference, recordIdInput } from "./references";

const runActionInput = z.object({
  actionId: z.string().min(1).max(80).describe("The action id, as listed by list_actions"),
  input: jsonObjectSchema
    .default({})
    .describe("The action's input, matching its JSON Schema from list_actions"),
  pluginId: pluginIdSchema.describe("The plugin id, as listed by list_actions"),
  target: z
    .strictObject({
      attribute: attributeReference.optional(),
      object: objectReference.optional(),
      recordIds: z.array(recordIdInput).max(500).optional(),
    })
    .default({})
    .describe(
      "What the action runs on: an object for object actions, plus record ids for records actions, plus an attribute for attribute actions; nothing for workspace actions",
    ),
});

const registeredAction = (registry: PluginRegistry, pluginId: string, actionId: string) =>
  registry.plugins.get(pluginId)?.actions.get(actionId);

/**
 * Whether running this action needs the person's approval: every action except those declared
 * read-only (they change nothing, e.g. a web search). Unknown actions need it.
 */
export const actionRequiresApproval = (
  registry: PluginRegistry,
  pluginId: string,
  actionId: string,
) => !registeredAction(registry, pluginId, actionId)?.readOnly;

/**
 * Agents may only run actions their plugin offers to agents (unknown ones fail in the runtime),
 * and an attribute action needs its attribute.
 */
const assertAgentAction = (
  pluginId: string,
  actionId: string,
  target: { attribute?: string; object?: string },
) => {
  const action = registeredAction(getPluginRegistry(), pluginId, actionId);
  if (action && !action.agent) {
    throw forbidden(`"${action.title}" can only be run from the app, not by an agent.`);
  }
  if (action?.target === "attribute" && !target.attribute) {
    throw badRequest(
      `"${action.title}" runs on an attribute: pass target.attribute (its slug or id) with target.object.`,
    );
  }
};

export const runAction = defineAgentTool({
  description:
    "Runs a plugin action (see list_actions or describe_workspace) on its target, e.g. compute an AI attribute for some records or search the web. Quick actions answer with their result; long ones start a background run: report that it started and check it with get_run instead of waiting. Actions marked readOnly in list_actions only look things up and change nothing; the others can write records. Actions may use paid AI or search services.",
  effects: { destructive: true, idempotent: false, openWorld: true, writes: true },
  execute: async (workspace, input) => {
    assertAgentAction(input.pluginId, input.actionId, input.target);
    const { attribute, object, recordIds } = input.target;
    if (attribute && !object) {
      throw badRequest("Pass target.object along with target.attribute.");
    }
    const target: ActionTarget = { recordIds };
    if (object) {
      const index = await openObjectIndex(workspace, object);
      target.object = index.object.id;
      target.attributeId = attribute ? index.resolve(attribute).id : undefined;
    }
    const outcome = await runPluginAction(workspace, {
      actionId: input.actionId,
      input: input.input,
      pluginId: input.pluginId,
      target,
    });
    const result: JsonObject =
      outcome.kind === "run"
        ? {
            next: "The action continues in the background; check it with get_run.",
            run: compactRun(outcome.run),
          }
        : { data: compactValue(outcome.data, LIST_TEXT_LIMIT), message: outcome.message };
    return result;
  },
  inputSchema: runActionInput,
  label: (input) => `Run ${input.pluginId}/${input.actionId}`,
  name: "run_action",
  requiresApproval: (_workspace, input) =>
    Promise.resolve(actionRequiresApproval(getPluginRegistry(), input.pluginId, input.actionId)),
  scope: "plugins:run",
  title: "Run a plugin action",
});
