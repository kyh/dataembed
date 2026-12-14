import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
import { jsonObjectSchema } from "../value/value-schema.ts";
import {
  bundledPluginSummarySchema,
  pluginDetailSchema,
  pluginRefInput,
  pluginSummarySchema,
  setPluginEnabledInput,
  updatePluginSettingsInput,
} from "./plugin-schema.ts";
import { uiSpecExampleSchema } from "./ui-spec-examples.ts";
import {
  previewPluginInput,
  workspacePluginManifestInput,
  workspacePluginRefInput,
  workspacePluginResetSchema,
  writtenPluginSchema,
} from "./workspace-plugin-schema.ts";

const WORKSPACE_PLUGIN_READS = ["plugins", "actions", "layouts", "activity"] as const;

const changedPlugin = z.object({ plugin: bundledPluginSummarySchema });

export const pluginContract = {
  create: workspaceBase
    .meta(
      openapi({
        description:
          "Builds a plugin: pages of its own (a param makes one serve every record), panels adding sections to home, sidebar, record.side or record.tabs (record panels take when: { objects }), themes a shell layout can pick, actions (one call each, run by people and with actions_run), instructions and skills every agent session of its viewers gets, and agent profiles (instructions and skills to load first) a thread, automation, MCP URL or template picks. The manifest follows plugins_manifest_schema: read it first. It is the person's own (Just me, version mine) until an owner or admin saves it for everyone. Prefer a spec body: catalog nodes showing what its bindings read through read tools (records.list), a node showing one with { $data: key, path }, an input naming a record panel's record with { $context: \"recordId\" } or \"object\", a page's param with { $param }. A frame body (HTML with inline scripts calling its declared procedures through window.dataembed) is only for what the catalog can't draw. Give default.order to place a panel. A manifest that can't work is refused, naming each problem and where: fix them and call again.",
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
    .output(writtenPluginSchema),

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
    .output(z.object({ deleted: z.literal(true) })),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "One plugin. A bundled one (origin bundled): its tier (core: always on; default: on until an admin turns it off), its status (state enabled, disabled or needs_configuration: on but lacking setup, reason says why; byDefault: following its tier), settings (JSON Schema and values), actions, and contributions (view types, page sections, data source types, sample databases) with their option schemas. A workspace plugin (origin workspace, id ws-…): its panels' bodies, which version the person sees (version: mine, only theirs; mine_over_everyone, theirs over everyone's; or everyone), and diagnostics: what of it doesn't work now.",
        summary: "Get a plugin",
      }),
      access(AGENT_READ),
    )
    .input(pluginRefInput)
    .output(z.object({ plugin: pluginDetailSchema })),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "Every plugin: the bundled ones (origin bundled) with tier, status (enabled, disabled or needs_configuration; reason says why), settings, actions and contributions, as plugins_get gives them; then the workspace's own (origin workspace) the person sees, with their version and panels.",
        summary: "List plugins",
      }),
      access(AGENT_READ),
    )
    .output(z.object({ plugins: z.array(pluginSummarySchema) })),

  manifestSchema: workspaceBase
    .meta(
      openapi({
        description:
          "The JSON Schema of the manifest plugins_create and plugins_update take (identity, panels, places, bodies, the spec catalog's nodes, bindings and actions), a working example spec per node, and rules for dashboards",
        summary: "Get the plugin manifest schema",
      }),
      access(AGENT_READ),
    )
    .output(
      z.object({
        dashboardRules: z.array(z.string()),
        examples: z.array(uiSpecExampleSchema),
        schema: jsonObjectSchema,
      }),
    ),

  preview: workspaceBase
    .meta(
      openapi({
        description:
          'Check a manifest without installing it. Bind {"$object":"deal"} and {"$field":"deal.amount","types":["number"]} with bindings {"deal":"opportunities","deal.amount":"value"} (types optional). Review the result before plugins_create or plugins_update.',
        summary: "Preview a workspace plugin",
      }),
      access(AGENT_READ),
    )
    .input(previewPluginInput)
    .output(workspacePluginManifestInput),

  reset: workspaceBase
    .meta(
      openapi({
        description:
          "Drops the person's own version of a workspace plugin: from mine_over_everyone, everyone's shows again (kind reverted, with it); from mine, only theirs, it is gone (kind removed). Refused on everyone's: none of it is theirs. Undo brings it back.",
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
    .output(workspacePluginResetSchema),

  saveForEveryone: workspaceBase
    .meta(
      openapi({
        description:
          "Makes the person's own version of a workspace plugin (mine or mine_over_everyone) everyone's: every member sees it, and theirs stops overriding it. Refused on everyone's. Only when asked to share it. A frame's declared calls then run as whoever opens it.",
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
    .output(writtenPluginSchema),

  setEnabled: workspaceBase
    .meta(
      openapi({
        description:
          "Turns a bundled plugin on or off for the workspace; answers its status. Off hides its actions, view types (their views show as tables), page sections and the notes it gives agents, starts none of its jobs or threads and refuses every call the running ones make until it's on again, deleting nothing. Core plugins (always on) refuse.",
        summary: "Enable or disable a plugin",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: ["plugins", "actions", "layouts", "objects.get", "workspaces.get"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(setPluginEnabledInput)
    .output(changedPlugin),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Replaces a workspace plugin's whole manifest (plugins_get's plugin without origin, version, updatedAt and diagnostics) for the person only: over everyone's version, theirs shows instead (mine_over_everyone) until plugins_reset. Checked as plugins_create checks it.",
        summary: "Update a workspace plugin",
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
    .output(writtenPluginSchema),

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
        invalidates: ["plugins", "actions"],
        kind: "write",
        scope: "admin",
      }),
    )
    .input(updatePluginSettingsInput)
    .output(changedPlugin),
};
