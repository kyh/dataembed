import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { protectedBase } from "../base";
import type { JsonValue } from "../crm/value-schema";
import type { ActionResult, PluginActionInfo, PluginInfo, Run, RunEvent } from "./plugin-schema";
import {
  callPluginInput,
  listActionsInput,
  listRunsInput,
  pluginRefInput,
  runActionInput,
  runIdInput,
  setPluginEnabledInput,
  updatePluginSettingsInput,
} from "./plugin-schema";

export const pluginContract = {
  call: protectedBase
    .meta(
      openapi({
        description:
          "Calls a plugin-defined method (the plugin's own UI uses these). Input and output are validated by the plugin.",
        summary: "Call a plugin method",
      }),
    )
    .input(callPluginInput)
    .output(type<{ output: JsonValue }>()),

  get: protectedBase
    .meta(openapi({ summary: "Get a plugin" }))
    .input(pluginRefInput)
    .output(type<{ plugin: PluginInfo }>()),

  list: protectedBase
    .meta(
      openapi({
        description:
          "Lists every available plugin with the workspace's installation state, settings (secrets are never returned, only whether they are set), actions and field types.",
        summary: "List plugins",
      }),
    )
    .output(type<{ plugins: PluginInfo[] }>()),

  listActions: protectedBase
    .meta(
      openapi({
        description:
          "Actions offered by enabled plugins, for an object (object, records and attribute targets) or the workspace.",
        summary: "List plugin actions",
      }),
    )
    .input(listActionsInput)
    .output(type<{ actions: PluginActionInfo[] }>()),

  runAction: protectedBase
    .meta(
      openapi({
        description:
          "Runs a plugin action against a target (an object, selected records or an attribute). Quick actions return a result; long ones return a run to poll with runs.get.",
        summary: "Run a plugin action",
      }),
    )
    .input(runActionInput)
    .output(type<ActionResult>()),

  setEnabled: protectedBase
    .meta(openapi({ summary: "Enable or disable a plugin" }))
    .input(setPluginEnabledInput)
    .output(type<{ plugin: PluginInfo }>()),

  updateSettings: protectedBase
    .meta(
      openapi({
        description: "Updates a plugin's settings and write-only secrets for this workspace.",
        summary: "Update plugin settings",
      }),
    )
    .input(updatePluginSettingsInput)
    .output(type<{ plugin: PluginInfo }>()),
};

export const runContract = {
  cancel: protectedBase
    .meta(
      openapi({
        description: "Requests cancellation. Work already written is kept.",
        summary: "Cancel a run",
      }),
    )
    .input(runIdInput)
    .output(type<{ run: Run }>()),

  get: protectedBase
    .meta(
      openapi({
        description: "A run with its log. Poll while status is queued or running.",
        summary: "Get a run",
      }),
    )
    .input(runIdInput)
    .output(type<{ events: RunEvent[]; run: Run }>()),

  list: protectedBase
    .meta(openapi({ summary: "List runs" }))
    .input(listRunsInput)
    .output(type<{ nextCursor: string | null; runs: Run[] }>()),
};
