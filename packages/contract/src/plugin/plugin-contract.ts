import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import type { AgentAccess } from "../access";
import { access } from "../access";
import { workspaceBase } from "../base";
import type { ActionResult, PluginActionInfo, PluginInfo } from "./plugin-schema";
import {
  listActionsInput,
  pluginRefInput,
  runActionInput,
  setPluginEnabledInput,
  setPluginSecretsInput,
  updatePluginSettingsInput,
} from "./plugin-schema";

/** What every member sees of plugins: no record data and no credentials. */
const browse: AgentAccess = { callers: "agents", idempotent: true, kind: "read", scope: "read" };

export const pluginContract = {
  get: workspaceBase
    .meta(
      openapi({
        description:
          "One plugin with its tier (core: built in and always on; default: on until an admin turns it off) and its state in this workspace (enabled, disabled, needs_configuration: on but lacking something to set up, or unavailable: on, lacking nothing, but not working right now; stateMessage says why), its settings (their JSON Schema and values), which secrets are set (never their values), its actions, and what it contributes (field types, view types, page sections, connection forms, sample databases) with their config and option schemas.",
        summary: "Get a plugin",
      }),
      access(browse),
    )
    .input(pluginRefInput)
    .output(type<{ plugin: PluginInfo }>()),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "Every plugin with its tier (core or default) and state in this workspace (enabled, disabled, needs_configuration: on but lacking something to set up, or unavailable: on, lacking nothing, but not working right now; stateMessage says why), settings (JSON Schema and values), which secrets are set (never their values), actions, and contributions with their config and option schemas: a field type's config schema is what attributes_update takes in config.plugin.",
        summary: "List plugins",
      }),
      access(browse),
    )
    .output(type<{ plugins: PluginInfo[] }>()),

  listActions: workspaceBase
    .meta(
      openapi({
        description:
          "The plugin actions you can run with plugins_run_action: for an object (on it, its records or an attribute), or without one the workspace-wide ones. Each comes with its target kind and the JSON Schema of its input. Only on, ready plugins' actions offered to agents are listed.",
        summary: "List plugin actions",
      }),
      access(browse),
    )
    .input(listActionsInput)
    .output(type<{ actions: PluginActionInfo[] }>()),

  runAction: workspaceBase
    .meta(
      openapi({
        description:
          "Runs a plugin action on its target: an object (object actions), records of it (records actions, with recordIds), one of its attributes (attribute actions), or nothing (workspace actions). input follows the action's JSON Schema. It answers within 40 seconds with its result, or with the job it started for longer work (follow it with jobs_get). Actions may use paid AI or search services and may change records.",
        summary: "Run a plugin action",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: ["records", "jobs"],
        kind: "write",
        openWorld: true,
        scope: "write",
      }),
    )
    .input(runActionInput)
    .output(type<ActionResult>()),

  setEnabled: workspaceBase
    .meta(
      openapi({
        description:
          "Turns a plugin on or off for the workspace. An enabled plugin's automations act with the write scope; turning one off hides its actions and field types. Built-in plugins are always on and refuse.",
        summary: "Enable or disable a plugin",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        // Its sections come and go from layouts, and views of its types follow it.
        invalidates: ["plugins", "layouts", "objects.get"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(setPluginEnabledInput)
    .output(type<{ plugin: PluginInfo }>()),

  setSecrets: workspaceBase
    .meta(
      openapi({
        description:
          "Sets or clears a plugin's secrets (its providers' API keys) for this workspace: a value sets one, null clears it, others are kept. Secrets are never returned. A key typed in a conversation passes through it: offer Settings → Plugins too.",
        summary: "Set plugin secrets",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: ["plugins"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(setPluginSecretsInput)
    .output(type<{ plugin: PluginInfo }>()),

  updateSettings: workspaceBase
    .meta(
      openapi({
        description:
          "Updates a plugin's settings for this workspace: the keys given change, null resets one; each value must fit the setting's JSON Schema (plugins_get).",
        summary: "Update plugin settings",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: ["plugins"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(updatePluginSettingsInput)
    .output(type<{ plugin: PluginInfo }>()),
};
