// Each plugin is a layer of target `plugin`, written, logged and undone as any layer is. A manifest
// is checked when written, and again before everyone gets it: the procedures a panel may call can
// change after it was written.
import { accessAt } from "@repo/contract";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/crm/value-schema";
import { iconNameSchema } from "@repo/contract/icon";
import type { Audience, Layers, LayerTarget } from "@repo/contract/layer/layer-schema";
import { promote, withMine } from "@repo/contract/layer/layers";
import type {
  StoredPanel,
  WorkspacePluginDetail,
  WorkspacePluginDiagnostic,
  WorkspacePluginInfo,
  WorkspacePluginManifest,
  WorkspacePluginReset,
  WorkspacePluginVersion,
} from "@repo/contract/plugin/workspace-plugin-schema";
import {
  parseWorkspacePluginManifest,
  shownWorkspacePlugin,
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

/** Each panel parsed alone, so one out of date drops alone. */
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

export interface ResolvedWorkspacePlugin {
  createdAt: Date;
  id: string;
  manifest: StoredManifest;
  updatedAt: Date;
  version: WorkspacePluginVersion;
}

const UPDATED_IN = {
  everyone: "everyone",
  mine: "me",
  mine_over_everyone: "me",
} as const satisfies Record<WorkspacePluginVersion, Audience>;

/** Everyone else still sees everyone's version of one the deleter changed for themselves. */
const DELETION_SEEN_BY = {
  everyone: "everyone",
  mine: "me",
  mine_over_everyone: "everyone",
} as const satisfies Record<WorkspacePluginVersion, Audience>;

const resolvedOf = (
  id: string,
  { createdAt, layers, updatedAt }: PluginLayers,
): ResolvedWorkspacePlugin | null => {
  const shown = shownWorkspacePlugin(layers);
  const manifest = shown === null ? null : storedManifestOf(id, shown.manifest);
  if (shown === null || manifest === null) {
    return null;
  }
  return {
    createdAt,
    id,
    manifest,
    updatedAt: updatedAt[UPDATED_IN[shown.version]] ?? createdAt,
    version: shown.version,
  };
};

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
  id,
  manifest,
  updatedAt,
  version,
}: ResolvedWorkspacePlugin): WorkspacePluginInfo => ({
  description: manifest.description,
  icon: manifest.icon,
  id,
  name: manifest.name,
  origin: "workspace",
  panels: manifest.panels.map(({ body, ...declaration }) => ({
    ...declaration,
    body: body.kind === "spec" ? { kind: "spec" } : { calls: body.calls, kind: "frame" },
  })),
  updatedAt: updatedAt.toISOString(),
  version,
});

export const listWorkspacePlugins = async (
  workspace: WorkspaceContext,
): Promise<WorkspacePluginInfo[]> => {
  const plugins = await resolveWorkspacePlugins(workspace);
  return plugins.map(infoOf);
};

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

const unworkable = (name: string, diagnostics: readonly WorkspacePluginDiagnostic[]) =>
  new ORPCError("BAD_REQUEST", {
    data: { diagnostics },
    message: [
      `${name} can't work as written:`,
      ...diagnostics.map(({ message, path }) => `- ${path}: ${message}`),
    ].join("\n"),
  });

const workableJson = (manifest: WorkspacePluginManifest) => {
  const diagnostics = workspacePluginDiagnostics(manifest.panels, accessAt);
  if (diagnostics.length > 0) {
    throw unworkable(manifest.name, diagnostics);
  }
  // A parsed manifest is JSON: the schema holds nothing else.
  return jsonObjectSchema.parse(manifest);
};

const assertStillWorkable = (pluginId: string, value: JsonValue) => {
  const manifest = storedManifestOf(pluginId, value);
  const diagnostics =
    manifest === null ? [] : workspacePluginDiagnostics(manifest.panels, accessAt);
  if (manifest === null || diagnostics.length > 0) {
    throw unworkable(manifest?.name ?? pluginId, diagnostics);
  }
};

/** The person's own version, which only a reset or a save for everyone acts on. */
const ownManifest = (pluginId: string, layers: Layers, verb: "reset" | "save for everyone") => {
  const shown = shownWorkspacePlugin(layers);
  if (shown === null) {
    throw missing(pluginId);
  }
  if (shown.version === "everyone") {
    throw badRequest(
      `You see everyone's version of ${pluginId}, with none of your own to ${verb}.`,
    );
  }
  return shown.manifest;
};

const writtenInfo = async (workspace: WorkspaceContext, pluginId: string) => {
  const resolved = await resolveOne(workspace, pluginId);
  if (resolved === null) {
    throw missing(pluginId);
  }
  return infoOf(resolved);
};

const parsedManifest = (manifest: JsonObject) => {
  const parsed = parseWorkspacePluginManifest(manifest);
  if (!parsed.ok) {
    const name = z.string().safeParse(manifest.name).data ?? "The plugin";
    throw unworkable(name, parsed.diagnostics);
  }
  return { id: parsed.manifest.id, value: workableJson(parsed.manifest) };
};

export const createWorkspacePlugin = async (
  workspace: WorkspaceContext,
  input: { manifest: JsonObject },
): Promise<{ activityIds: string[]; plugin: WorkspacePluginInfo }> => {
  const { id, value } = parsedManifest(input.manifest);
  const { activityIds } = await writeLayers(workspace, targetOf(id), ["me"], (layers) => {
    if (shownWorkspacePlugin(layers) !== null) {
      throw conflict(`There is a plugin ${id} already: plugins_update changes it.`);
    }
    return { ...layers, me: withMine(layers, { set: { [WORKSPACE_PLUGIN_LAYER_PATH]: value } }) };
  });
  return { activityIds, plugin: await writtenInfo(workspace, id) };
};

/** Over everyone's, theirs shows instead; one equal to everyone's follows it again. */
export const updateWorkspacePlugin = async (
  workspace: WorkspaceContext,
  input: { manifest: JsonObject },
): Promise<{ activityIds: string[]; plugin: WorkspacePluginInfo }> => {
  const { id, value } = parsedManifest(input.manifest);
  const { activityIds } = await writeLayers(workspace, targetOf(id), ["me"], (layers) => {
    if (shownWorkspacePlugin(layers) === null) {
      throw missing(id);
    }
    return { ...layers, me: withMine(layers, { set: { [WORKSPACE_PLUGIN_LAYER_PATH]: value } }) };
  });
  return { activityIds, plugin: await writtenInfo(workspace, id) };
};

export const WORKSPACE_PLUGIN_MANIFEST_JSON_SCHEMA: JsonObject = jsonObjectSchema.parse(
  z.toJSONSchema(workspacePluginManifestSchema, { io: "input" }),
);

export const saveWorkspacePluginForEveryone = async (
  workspace: WorkspaceContext,
  { pluginId }: { pluginId: string },
): Promise<{ activityIds: string[]; plugin: WorkspacePluginInfo }> => {
  const { activityIds } = await writeLayers(
    workspace,
    targetOf(pluginId),
    ["everyone", "me"],
    (layers) => {
      assertStillWorkable(pluginId, ownManifest(pluginId, layers, "save for everyone"));
      return promote(layers, [WORKSPACE_PLUGIN_LAYER_PATH]);
    },
  );
  return { activityIds, plugin: await writtenInfo(workspace, pluginId) };
};

export const resetWorkspacePlugin = async (
  workspace: WorkspaceContext,
  { pluginId }: { pluginId: string },
): Promise<WorkspacePluginReset> => {
  const { activityIds } = await writeLayers(workspace, targetOf(pluginId), ["me"], (layers) => {
    ownManifest(pluginId, layers, "reset");
    return { ...layers, me: withMine(layers, { reset: [WORKSPACE_PLUGIN_LAYER_PATH] }) };
  });
  const resolved = await resolveOne(workspace, pluginId);
  return resolved === null
    ? { activityIds, kind: "removed" }
    : { activityIds, kind: "reverted", plugin: infoOf(resolved) };
};

/** Whether the plugin is still there is the activity log's to check. */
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

/** Final: undo refuses the entry and every change made to the plugin before. */
export const deleteWorkspacePlugin = async (
  workspace: WorkspaceContext,
  { pluginId }: { pluginId: string },
): Promise<{ deleted: boolean }> => {
  const resolved = await resolveOne(workspace, pluginId);
  if (resolved === null) {
    throw missing(pluginId);
  }
  const everyones =
    resolved.version === "mine_over_everyone"
      ? await resolveOne({ organizationId: workspace.organizationId, userId: null }, pluginId)
      : resolved;
  const deleted = await db.transaction(async (tx) => {
    const gone = await deletePluginLayers(tx, workspace.organizationId, pluginId);
    if (gone) {
      await insertActivity(tx, workspace, [
        {
          body: {
            audience: DELETION_SEEN_BY[resolved.version],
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
