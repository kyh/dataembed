import { oc, type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { AgentAccess } from "../access";
import { access } from "../access";
import type { ActionResult, PluginActionInfo, PluginInfo, Run, RunEvent } from "./plugin-schema";
import {
  getRunInput,
  listActionsInput,
  listRunsInput,
  MAX_RUN_WAIT_SECONDS,
  pluginRefInput,
  runActionInput,
  runIdInput,
  setPluginEnabledInput,
  setPluginSecretsInput,
  updatePluginSettingsInput,
} from "./plugin-schema";

/** What every member sees of plugins: no record data and no credentials. */
const browse: AgentAccess = {
  callers: "agents",
  idempotent: true,
  kind: "read",
  role: "member",
  scope: null,
};

export const pluginContract = {
  get: oc
    .meta(
      openapi({
        description:
          "One plugin with its tier (core: built in and always on; default: on until an admin turns it off) and its state in this workspace (enabled, disabled, needs_configuration: on but lacking something to set up, or unavailable: on, lacking nothing, but not working right now; stateMessage says why), its settings (their JSON Schema and values), which secrets are set (never their values), its actions, and what it contributes (field types, view types, page sections, data-source kinds, templates) with their config and option schemas.",
        summary: "Get a plugin",
      }),
      access(browse),
    )
    .input(pluginRefInput)
    .output(type<{ plugin: PluginInfo }>()),

  list: oc
    .meta(
      openapi({
        description:
          "Every plugin with its tier (core or default) and state in this workspace (enabled, disabled, needs_configuration: on but lacking something to set up, or unavailable: on, lacking nothing, but not working right now; stateMessage says why), settings (JSON Schema and values), which secrets are set (never their values), actions, and contributions with their config and option schemas: a field type's config schema is what attributes_create takes in config.plugin.",
        summary: "List plugins",
      }),
      access(browse),
    )
    .input(z.object({}))
    .output(type<{ plugins: PluginInfo[] }>()),

  listActions: oc
    .meta(
      openapi({
        description:
          "The plugin actions you can run with plugins_run_action: for an object (on it, its records or an attribute), or without one the workspace-wide ones (web search). Each comes with its target kind and the JSON Schema of its input. Only on, ready plugins' actions offered to agents are listed.",
        summary: "List plugin actions",
      }),
      access(browse),
    )
    .input(listActionsInput)
    .output(type<{ actions: PluginActionInfo[] }>()),

  runAction: oc
    .meta(
      openapi({
        description:
          "Runs a plugin action on its target: an object (object actions), records of it (records actions, with recordIds), one of its attributes (attribute actions), or nothing (workspace actions). input follows the action's JSON Schema. A quick action answers with its result within 40 seconds; a long one returns a run: wait for it with runs_get rather than running it again. Actions may use paid AI or search services and may change records.",
        summary: "Run a plugin action",
      }),
      access({
        callers: "agents",
        destructive: true,
        kind: "write",
        openWorld: true,
        role: "member",
        scope: "plugins:run",
      }),
    )
    .input(runActionInput)
    .output(type<ActionResult>()),

  setEnabled: oc
    .meta(
      openapi({
        description:
          "Turns a plugin on or off for the workspace. An enabled plugin's automations act with every scope; turning one off ends its runs and hides its actions and field types. Built-in plugins are always on and refuse.",
        summary: "Enable or disable a plugin",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        kind: "write",
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(setPluginEnabledInput)
    .output(type<{ plugin: PluginInfo }>()),

  setSecrets: oc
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
        kind: "write",
        role: "admin",
        scope: "credentials:manage",
      }),
    )
    .input(setPluginSecretsInput)
    .output(type<{ plugin: PluginInfo }>()),

  updateSettings: oc
    .meta(
      openapi({
        description:
          "Updates a plugin's settings for this workspace: the keys given change, null resets one; each value must fit the setting's JSON Schema (plugins_get).",
        summary: "Update plugin settings",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(updatePluginSettingsInput)
    .output(type<{ plugin: PluginInfo }>()),
};

const runReads: AgentAccess = {
  callers: "agents",
  idempotent: true,
  kind: "read",
  role: "member",
  scope: "plugins:run",
};

export const runContract = {
  cancel: oc
    .meta(
      openapi({
        description: "Asks a queued or running run to stop. What it already wrote is kept.",
        summary: "Cancel a run",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "member",
        scope: "plugins:run",
      }),
    )
    .input(runIdInput)
    .output(type<{ run: Run }>()),

  get: oc
    .meta(
      openapi({
        description: `A plugin run with its status, progress, result or error and its latest log lines. With waitSeconds (up to ${MAX_RUN_WAIT_SECONDS}) it answers once the run settles or the time is up; ask again while it is queued or running.`,
        summary: "Get a run",
      }),
      access(runReads),
    )
    .input(getRunInput)
    .output(type<{ events: RunEvent[]; run: Run }>()),

  list: oc
    .meta(
      openapi({
        description:
          "Plugin runs, newest first, optionally of one object or with one status: what is queued or running, and how finished ones ended.",
        summary: "List runs",
      }),
      access(runReads),
    )
    .input(listRunsInput)
    .output(type<{ nextCursor: string | null; runs: Run[] }>()),
};
