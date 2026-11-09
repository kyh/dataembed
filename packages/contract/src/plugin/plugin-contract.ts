import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { AgentAccess } from "../access";
import { access } from "../access";
import { activityIdsSchema } from "../activity/activity-schema";
import { workspaceBase } from "../base";
import { jsonObjectSchema } from "../crm/value-schema";
import {
  actionResultSchema,
  bundledPluginInfoSchema,
  listActionsInput,
  pluginActionInfoSchema,
  pluginDetailSchema,
  pluginInfoSchema,
  pluginRefInput,
  runActionInput,
  setPluginEnabledInput,
  setPluginSecretsInput,
  updatePluginSettingsInput,
} from "./plugin-schema";
import {
  workspacePluginInfoSchema,
  workspacePluginManifestInput,
  workspacePluginRefInput,
} from "./workspace-plugin-schema";

/** What every member sees of plugins: no record data and no credentials. */
const browse: AgentAccess = { callers: "agents", idempotent: true, kind: "read", scope: "read" };

/** A workspace plugin's sections come and go from layouts with it, and each write is logged. */
const WORKSPACE_PLUGIN_READS = ["plugins", "layouts", "activity"] as const;

const writtenPlugin = z.object({
  activityIds: activityIdsSchema,
  plugin: workspacePluginInfoSchema,
});

/** A bundled plugin as a change to it leaves it. */
const changedPlugin = z.object({ plugin: bundledPluginInfoSchema });

export const pluginContract = {
  create: workspaceBase
    .meta(
      openapi({
        description:
          "Builds a plugin whose panels add sections to pages: home.main, shell.sidebar, record.aside or record.tabs (record panels take when: { objects }). The manifest follows plugins_manifest_schema: read it first. It is the person's own (Just me) until an owner or admin saves it for everyone. Prefer a spec body: nodes of the app's catalog showing data its bindings read through read tools (records.list), a node showing one with { $data: key, path }, a record panel's input naming its record with { $context: \"recordId\" } or \"object\". A frame body (HTML with inline scripts calling its declared procedures through window.dataembed) is only for what the catalog can't draw. Give default.order to place a panel. A manifest that can't work is refused with each problem and where it is: fix them and call again.",
        summary: "Build a plugin",
      }),
      access({
        callers: "agents",
        invalidates: WORKSPACE_PLUGIN_READS,
        kind: "write",
        scope: "write",
      }),
    )
    .input(workspacePluginManifestInput)
    .output(writtenPlugin),

  delete: workspaceBase
    .meta(
      openapi({
        description:
          "Deletes a workspace plugin for everyone, every member's own version of it included. Only when asked to delete it: plugins_reset drops the person's own version.",
        summary: "Delete a workspace plugin",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: WORKSPACE_PLUGIN_READS,
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(workspacePluginRefInput)
    .output(z.object({ deleted: z.boolean() })),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "One plugin. A bundled one (origin bundled): its tier (core: always on; default: on until an admin turns it off), its state here (enabled, disabled, needs_configuration: on but lacking setup, or unavailable: on but not working now; stateMessage says why), settings (JSON Schema and values), which secrets are set (never their values), actions, and contributions (field types, view types, page sections, connection forms, sample databases) with their config and option schemas. A workspace plugin (origin workspace, id ws-…): its panels' bodies, whose version it is (audience), and diagnostics: what of it doesn't work now.",
        summary: "Get a plugin",
      }),
      access(browse),
    )
    .input(pluginRefInput)
    .output(z.object({ plugin: pluginDetailSchema })),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "Every plugin: the bundled ones (origin bundled) with tier, state (enabled, disabled, needs_configuration or unavailable; stateMessage says why), settings, which secrets are set, actions and contributions, as plugins_get gives them (a field type's config schema is what attributes_update takes in config.plugin); then the workspace's own (origin workspace) the person sees, with their panels.",
        summary: "List plugins",
      }),
      access(browse),
    )
    .output(z.object({ plugins: z.array(pluginInfoSchema) })),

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
    .output(z.object({ actions: z.array(pluginActionInfoSchema) })),

  manifestSchema: workspaceBase
    .meta(
      openapi({
        description:
          "The JSON Schema of a workspace plugin's manifest, which plugins_create and plugins_update take: its identity, panels and their slots, and bodies, a spec's catalog of nodes with their props, bindings and actions included.",
        summary: "Get the plugin manifest schema",
      }),
      access(browse),
    )
    .output(z.object({ schema: jsonObjectSchema })),

  reset: workspaceBase
    .meta(
      openapi({
        description:
          "Drops the person's own version of a workspace plugin: everyone's shows again, or a plugin only they had is gone. Undo brings it back.",
        summary: "Reset a workspace plugin",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: WORKSPACE_PLUGIN_READS,
        kind: "write",
        scope: "write",
      }),
    )
    .input(workspacePluginRefInput)
    .output(
      z.object({
        activityIds: activityIdsSchema,
        plugin: workspacePluginInfoSchema
          .nullable()
          .describe("The plugin as the person sees it now; null once it is gone"),
      }),
    ),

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
    .output(actionResultSchema),

  saveForEveryone: workspaceBase
    .meta(
      openapi({
        description:
          "Makes the person's own version of a workspace plugin everyone's: every member sees it, and theirs stops overriding it. Only when asked to share it. A frame's declared calls then run as whoever opens it.",
        summary: "Save a workspace plugin for everyone",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: WORKSPACE_PLUGIN_READS,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(workspacePluginRefInput)
    .output(writtenPlugin),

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
    .output(changedPlugin),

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
    .output(changedPlugin),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Replaces a workspace plugin's whole manifest (plugins_get gives it) for the person only: over everyone's version, theirs shows instead until plugins_reset. Checked as plugins_create checks it.",
        summary: "Change a workspace plugin",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: WORKSPACE_PLUGIN_READS,
        kind: "write",
        scope: "write",
      }),
    )
    .input(workspacePluginManifestInput)
    .output(writtenPlugin),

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
    .output(changedPlugin),
};
