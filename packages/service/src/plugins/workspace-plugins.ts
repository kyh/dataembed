/**
 * Workspace plugins as stored: each a layer of target `plugin` whose one path is its manifest
 * (`@repo/contract/plugin/workspace-plugin-schema`), written, logged and undone as any layer is
 * (`../crm/layers`). The person reading one sees their own version (Just me), else everyone's;
 * another member's own versions are theirs alone. Making and changing one writes the acted-for
 * person's own version (write scope); saving it for everyone and deleting it is for owners and
 * admins (the procedures' access). A manifest is checked when written, and again before everyone
 * gets it: what a panel may read and call is refused up front, with where and why.
 */
import { accessAt } from "@repo/contract";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/crm/value-schema";
import { iconNameSchema } from "@repo/contract/icon";
import type { Audience, Layers, LayerTarget } from "@repo/contract/layer/layer-schema";
import { liveMine, promote, resolveFields, withMine } from "@repo/contract/layer/layers";
import type {
  StoredPanel,
  WorkspacePluginDetail,
  WorkspacePluginDiagnostic,
  WorkspacePluginInfo,
  WorkspacePluginManifest,
} from "@repo/contract/plugin/workspace-plugin-schema";
import {
  parseWorkspacePluginManifest,
  storedPanelSchema,
  WORKSPACE_PLUGIN_LAYER_PATH,
  workspacePluginDiagnostics,
  workspacePluginManifestSchema,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { db } from "@repo/db/drizzle-client";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { insertActivity } from "../crm/activity-log";
import { badRequest, conflict, notFound } from "../crm/errors";
import type { DbExecutor } from "../crm/db-executor";
import type { LayerChangeEntry, PluginLayers } from "../crm/layers";
import { deletePluginLayers, readPluginLayers, undoLayerChange, writeLayers } from "../crm/layers";
import type { WorkspaceContext } from "../workspace/workspace-context";

const targetOf = (pluginId: string): LayerTarget => ({ kind: "plugin", pluginId });

/** A manifest as stored and read back: each panel parsed alone, so one out of date drops alone. */
interface StoredManifest {
  description: string;
  icon: WorkspacePluginInfo["icon"];
  name: string;
  panels: StoredPanel[];
}

const storedIdentitySchema = z.object({
  description: z.string(),
  icon: iconNameSchema,
  name: z.string(),
  panels: z.array(jsonValueSchema),
});

/** Stored manifests and panels that failed to parse, already logged (once per process). */
const unreadable = new Set<string>();

const warnOnce = (key: string, error: z.ZodError) => {
  if (!unreadable.has(key)) {
    unreadable.add(key);
    // The issue paths only: a manifest may quote customer values.
    console.warn(
      `[workspace-plugins] unreadable ${key}`,
      error.issues.map((issue) => issue.path.join(".")),
    );
  }
};

const storedManifestOf = (pluginId: string, value: JsonValue): StoredManifest | null => {
  const identity = storedIdentitySchema.safeParse(value);
  if (!identity.success) {
    warnOnce(pluginId, identity.error);
    return null;
  }
  const panels = identity.data.panels.flatMap((panel, index) => {
    const parsed = storedPanelSchema.safeParse(panel);
    if (!parsed.success) {
      warnOnce(`${pluginId} panels[${index}]`, parsed.error);
    }
    return parsed.success ? [parsed.data] : [];
  });
  return { ...identity.data, panels };
};

/** A workspace plugin as one person reads it. */
export interface ResolvedWorkspacePlugin {
  /** Whose version it is: their own, or everyone's. */
  audience: Audience;
  createdAt: Date;
  id: string;
  manifest: StoredManifest;
  /** Their own version, over one everyone has. */
  overridesEveryone: boolean;
  updatedAt: Date;
}

const resolvedOf = (
  id: string,
  { createdAt, layers, updatedAt }: PluginLayers,
): ResolvedWorkspacePlugin | null => {
  const { fields, mine } = resolveFields(layers);
  const value = fields[WORKSPACE_PLUGIN_LAYER_PATH];
  const manifest = value === undefined ? null : storedManifestOf(id, value);
  if (manifest === null) {
    return null;
  }
  const audience: Audience = mine.includes(WORKSPACE_PLUGIN_LAYER_PATH) ? "me" : "everyone";
  return {
    audience,
    createdAt,
    id,
    manifest,
    overridesEveryone:
      audience === "me" && Object.hasOwn(layers.everyone, WORKSPACE_PLUGIN_LAYER_PATH),
    updatedAt: updatedAt[audience] ?? createdAt,
  };
};

/**
 * The workspace plugins `reader` sees, oldest first: their own version of each, else everyone's.
 * What makes a layout's sections of them (`../crm/layouts`).
 */
export const resolveWorkspacePlugins = async (
  reader: Pick<WorkspaceContext, "organizationId" | "userId">,
  executor: DbExecutor = db,
): Promise<ResolvedWorkspacePlugin[]> => {
  const stored = await readPluginLayers(executor, reader);
  return [...stored]
    .flatMap(([id, layers]) => resolvedOf(id, layers) ?? [])
    .toSorted(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() || Number(a.id > b.id) - Number(a.id < b.id),
    );
};

const resolveOne = async (
  reader: Pick<WorkspaceContext, "organizationId" | "userId">,
  pluginId: string,
) => {
  const read = await readPluginLayers(db, reader, pluginId);
  const stored = read.get(pluginId);
  return stored === undefined ? null : resolvedOf(pluginId, stored);
};

const missing = (pluginId: string) => notFound(`No plugin ${pluginId} in this workspace.`);

const infoOf = ({
  audience,
  id,
  manifest,
  overridesEveryone,
  updatedAt,
}: ResolvedWorkspacePlugin): WorkspacePluginInfo => ({
  audience,
  description: manifest.description,
  icon: manifest.icon,
  id,
  name: manifest.name,
  origin: "workspace",
  overridesEveryone,
  panels: manifest.panels.map(({ body, ...declaration }) => ({
    ...declaration,
    body: body.kind === "spec" ? { kind: "spec" } : { calls: body.calls, kind: "frame" },
  })),
  updatedAt: updatedAt.toISOString(),
});

/** Every workspace plugin the caller sees, oldest first, without its panels' bodies. */
export const listWorkspacePlugins = async (
  workspace: WorkspaceContext,
): Promise<WorkspacePluginInfo[]> => {
  const plugins = await resolveWorkspacePlugins(workspace);
  return plugins.map(infoOf);
};

/** One workspace plugin as the caller sees it, its panels' bodies and what of them fails now. */
export const getWorkspacePlugin = async (
  workspace: WorkspaceContext,
  pluginId: string,
): Promise<WorkspacePluginDetail> => {
  const resolved = await resolveOne(workspace, pluginId);
  if (resolved === null) {
    throw missing(pluginId);
  }
  return {
    ...infoOf(resolved),
    diagnostics: workspacePluginDiagnostics(resolved.manifest.panels, accessAt),
    panels: resolved.manifest.panels,
  };
};

/** The BAD_REQUEST of a manifest that can't work as written: each problem, where it is. */
const unworkable = (name: string, diagnostics: readonly WorkspacePluginDiagnostic[]) =>
  new ORPCError("BAD_REQUEST", {
    data: { diagnostics },
    message: [
      `${name} can't work as written:`,
      ...diagnostics.map(({ message, path }) => `- ${path}: ${message}`),
    ].join("\n"),
  });

/**
 * A manifest as stored, once it holds up: a panel may read and call only what
 * `workspacePluginDiagnostics` admits. BAD_REQUEST listing each problem otherwise.
 */
const workableJson = (manifest: WorkspacePluginManifest) => {
  const diagnostics = workspacePluginDiagnostics(manifest.panels, accessAt);
  if (diagnostics.length > 0) {
    throw unworkable(manifest.name, diagnostics);
  }
  // A parsed manifest is JSON: the schema holds nothing else.
  return jsonObjectSchema.parse(manifest);
};

/**
 * Refuses a stored manifest that no longer works (BAD_REQUEST, as `workableJson`): the procedures
 * a panel may call can change after it was written.
 */
const assertStillWorkable = (pluginId: string, value: JsonValue) => {
  const manifest = storedManifestOf(pluginId, value);
  const diagnostics =
    manifest === null ? [] : workspacePluginDiagnostics(manifest.panels, accessAt);
  if (manifest === null || diagnostics.length > 0) {
    throw unworkable(manifest?.name ?? pluginId, diagnostics);
  }
};

const shown = (layers: Layers) => resolveFields(layers).fields[WORKSPACE_PLUGIN_LAYER_PATH];

/** The plugin as the caller sees it after a write; NOT_FOUND once a delete took it meanwhile. */
const writtenInfo = async (workspace: WorkspaceContext, pluginId: string) => {
  const resolved = await resolveOne(workspace, pluginId);
  if (resolved === null) {
    throw missing(pluginId);
  }
  return infoOf(resolved);
};

/**
 * A manifest an agent sent as plain JSON, parsed and checked (`workableJson`): BAD_REQUEST listing
 * what doesn't parse or can't work.
 */
const parsedManifest = (manifest: JsonObject) => {
  const parsed = parseWorkspacePluginManifest(manifest);
  if (!parsed.ok) {
    const name = z.string().safeParse(manifest.name).data ?? "The plugin";
    throw unworkable(name, parsed.diagnostics);
  }
  return { id: parsed.manifest.id, value: workableJson(parsed.manifest) };
};

/**
 * Makes a workspace plugin, as the acted-for person's own (Just me): CONFLICT when they already
 * see one by its id.
 */
export const createWorkspacePlugin = async (
  workspace: WorkspaceContext,
  input: { manifest: JsonObject },
): Promise<{ activityIds: string[]; plugin: WorkspacePluginInfo }> => {
  const { id, value } = parsedManifest(input.manifest);
  const { activityIds } = await writeLayers(workspace, targetOf(id), ["me"], (layers) => {
    if (shown(layers) !== undefined) {
      throw conflict(`There is a plugin ${id} already: plugins_update changes it.`);
    }
    return { ...layers, me: withMine(layers, { set: { [WORKSPACE_PLUGIN_LAYER_PATH]: value } }) };
  });
  return { activityIds, plugin: await writtenInfo(workspace, id) };
};

/**
 * Replaces a workspace plugin's manifest in the acted-for person's own version: over everyone's,
 * theirs shows instead (one equal to everyone's follows it again). NOT_FOUND for one they don't
 * see.
 */
export const updateWorkspacePlugin = async (
  workspace: WorkspaceContext,
  input: { manifest: JsonObject },
): Promise<{ activityIds: string[]; plugin: WorkspacePluginInfo }> => {
  const { id, value } = parsedManifest(input.manifest);
  const { activityIds } = await writeLayers(workspace, targetOf(id), ["me"], (layers) => {
    if (shown(layers) === undefined) {
      throw missing(id);
    }
    return { ...layers, me: withMine(layers, { set: { [WORKSPACE_PLUGIN_LAYER_PATH]: value } }) };
  });
  return { activityIds, plugin: await writtenInfo(workspace, id) };
};

/** A manifest's JSON Schema, the spec catalog's included, as agents read it before writing one. */
export const WORKSPACE_PLUGIN_MANIFEST_JSON_SCHEMA: JsonObject = jsonObjectSchema.parse(
  z.toJSONSchema(workspacePluginManifestSchema, { io: "input" }),
);

/**
 * Makes the acted-for person's own version of a plugin everyone's, checked again first: the
 * procedures a panel may call can change after it was written.
 */
export const saveWorkspacePluginForEveryone = async (
  workspace: WorkspaceContext,
  { pluginId }: { pluginId: string },
): Promise<{ activityIds: string[]; plugin: WorkspacePluginInfo }> => {
  const { activityIds } = await writeLayers(
    workspace,
    targetOf(pluginId),
    ["everyone", "me"],
    (layers) => {
      const mine = liveMine(layers)[WORKSPACE_PLUGIN_LAYER_PATH];
      if (mine === undefined) {
        throw shown(layers) === undefined
          ? missing(pluginId)
          : badRequest(`You have no version of your own of ${pluginId} to save for everyone.`);
      }
      assertStillWorkable(pluginId, mine.value);
      return promote(layers, [WORKSPACE_PLUGIN_LAYER_PATH]);
    },
  );
  return { activityIds, plugin: await writtenInfo(workspace, pluginId) };
};

/**
 * Drops the acted-for person's own version of a plugin: everyone's shows again, or one only they
 * had is gone (null). Nothing to drop changes nothing.
 */
export const resetWorkspacePlugin = async (
  workspace: WorkspaceContext,
  { pluginId }: { pluginId: string },
): Promise<{ activityIds: string[]; plugin: WorkspacePluginInfo | null }> => {
  const { activityIds } = await writeLayers(workspace, targetOf(pluginId), ["me"], (layers) => {
    if (shown(layers) === undefined) {
      throw missing(pluginId);
    }
    return { ...layers, me: withMine(layers, { reset: [WORKSPACE_PLUGIN_LAYER_PATH] }) };
  });
  const resolved = await resolveOne(workspace, pluginId);
  return { activityIds, plugin: resolved === null ? null : infoOf(resolved) };
};

/**
 * Undoes a change to a workspace plugin inside `tx` (`undoLayerChange`), checking a manifest it
 * brings back as `saveWorkspacePluginForEveryone` does. Whether the plugin is still there is the
 * activity log's to check (`../crm/activity`).
 */
export const undoWorkspacePluginChange = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  { change, entryId, pluginId }: { change: LayerChangeEntry; entryId: string; pluginId: string },
) => {
  const written = await undoLayerChange(tx, workspace, entryId, change);
  const restored = written.deltas[change.audience]?.after[WORKSPACE_PLUGIN_LAYER_PATH];
  if (restored !== undefined) {
    assertStillWorkable(pluginId, restored.value);
  }
  return written.activityIds;
};

/**
 * Deletes a plugin the caller sees for everyone, every member's own version included, and logs it
 * (`plugin_deleted`) by everyone's name for it, or, when only the caller had it, by theirs and for
 * them alone. Final: undo refuses the entry and every change made to the plugin before
 * (`../crm/activity`).
 */
export const deleteWorkspacePlugin = async (
  workspace: WorkspaceContext,
  { pluginId }: { pluginId: string },
): Promise<{ deleted: boolean }> => {
  const resolved = await resolveOne(workspace, pluginId);
  if (resolved === null) {
    throw missing(pluginId);
  }
  const everyones = resolved.overridesEveryone
    ? await resolveOne({ organizationId: workspace.organizationId, userId: null }, pluginId)
    : resolved;
  const deleted = await db.transaction(async (tx) => {
    const gone = await deletePluginLayers(tx, workspace.organizationId, pluginId);
    if (gone) {
      await insertActivity(tx, workspace, [
        {
          body: {
            audience: resolved.overridesEveryone ? "everyone" : resolved.audience,
            kind: "plugin_deleted",
            name: (everyones ?? resolved).manifest.name,
            pluginId,
          },
          objectId: null,
          recordId: null,
        },
      ]);
    }
    return gone;
  });
  return { deleted };
};
