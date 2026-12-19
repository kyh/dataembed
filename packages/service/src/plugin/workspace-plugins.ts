import { ORPCError } from "@orpc/server";
import { accessAt } from "@repo/contract";
import { storedIconSchema } from "@repo/contract/icon";
import type { Audience, Layers, LayerTarget } from "@repo/contract/layer/layer-schema";
import { changeLayer } from "@repo/contract/layer/layers";
import type { TemplateSetup } from "@repo/contract/plugin/template-setup";
import { SETUP_KEYS } from "@repo/contract/plugin/template-setup";
import { workspaceActionSchema } from "@repo/contract/plugin/workspace-action";
import { inCurrentFormat } from "@repo/contract/plugin/workspace-plugin-format";
import type {
  previewPluginInput,
  WorkspacePluginDiagnostic,
  WorkspacePluginReset,
  WorkspacePluginVersion,
} from "@repo/contract/plugin/workspace-plugin-schema";
import {
  checkWorkspacePluginManifest,
  shownWorkspacePlugin,
  storedPageSchema,
  storedPanelSchema,
  WORKSPACE_PLUGIN_LAYER_PATH,
  workspacePluginDiagnostics,
  workspacePluginManifestSchema,
  workspacePluginSummarySchema,
  workspaceProfileSchema,
  workspaceSkillSchema,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { truncate } from "@repo/contract/text";
import { themeContributionSchema } from "@repo/contract/theme/theme-schema";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { jsonObjectSchema, jsonValueSchema } from "@repo/contract/value/value-schema";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { z } from "zod";

import { insertActivity } from "../activity/activity-log.ts";
import { badRequest, conflict, notFound, warnUnreadableOnce } from "../errors.ts";
import type { LayerChangeEntry, PluginLayers } from "../layer/layers.ts";
import {
  deletePluginLayers,
  insertEveryoneLayer,
  lockLayers,
  readPluginLayers,
  saveForEveryoneIn,
  undoLayerChange,
  writeLayers,
  writeLayersIn,
} from "../layer/layers.ts";
import { SKILLS } from "../skill/skills.ts";
import type { ActingContext, WorkspaceContext } from "../workspace/workspace-context.ts";
import { bindManifest } from "./bind-manifest.ts";
import { inputJsonSchema } from "./json-schema.ts";
import { applyTemplateSetup } from "./template-setup.ts";

const targetOf = (pluginId: string) => ({ kind: "plugin", pluginId }) satisfies LayerTarget;

const storedIdentitySchema = z.object({
  actions: z.array(jsonValueSchema).default([]),
  description: z.string(),
  icon: storedIconSchema,
  instructions: z.string().nullable().catch(null),
  name: z.string(),
  pages: z.array(jsonValueSchema).default([]),
  panels: z.array(jsonValueSchema),
  profiles: z.array(jsonValueSchema).default([]),
  skills: z.array(jsonValueSchema).default([]),
  themes: z.array(jsonValueSchema).default([]),
});

const storedManifestOf = (pluginId: string, value: JsonValue) => {
  const identity = storedIdentitySchema.safeParse(inCurrentFormat(value));

  if (!identity.success) {
    warnUnreadableOnce("workspace-plugins", pluginId, identity.error);

    return null;
  }

  const read = <T>(
    key: "actions" | "pages" | "panels" | "profiles" | "skills" | "themes",
    schema: z.ZodType<T>,
  ) =>
    identity.data[key].flatMap((item, index) => {
      const parsed = schema.safeParse(item);

      if (!parsed.success) {
        warnUnreadableOnce("workspace-plugins", `${pluginId} ${key}[${index}]`, parsed.error);

        return [];
      }

      return [parsed.data];
    });

  return {
    ...identity.data,
    actions: read("actions", workspaceActionSchema),
    pages: read("pages", storedPageSchema),
    panels: read("panels", storedPanelSchema),
    profiles: read("profiles", workspaceProfileSchema),
    skills: read("skills", workspaceSkillSchema),
    themes: read("themes", themeContributionSchema),
  };
};

export interface ResolvedWorkspacePlugin {
  createdAt: Date;
  id: string;
  manifest: NonNullable<ReturnType<typeof storedManifestOf>>;
  updatedAt: Date;
  version: WorkspacePluginVersion;
}

const UPDATED_IN = {
  everyone: "everyone",
  mine: "me",
  mine_over_everyone: "me",
} as const satisfies Record<WorkspacePluginVersion, Audience>;

const DELETION_SEEN_BY = {
  everyone: "everyone",
  mine: "me",
  mine_over_everyone: "everyone",
} as const satisfies Record<WorkspacePluginVersion, Audience>;

const resolvedOf = (id: string, { createdAt, layers, updatedAt }: PluginLayers) => {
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
  reader: Pick<WorkspaceContext, "workspaceId" | "userId">,
) => {
  const stored = await readPluginLayers(db, reader);

  return [...stored]
    .flatMap(([id, layers]) => resolvedOf(id, layers) ?? [])
    .toSorted(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() || Number(a.id > b.id) - Number(a.id < b.id),
    );
};

const resolveOne = async (
  reader: Pick<ActingContext, "workspaceId" | "userId">,
  pluginId: string,
) => {
  const read = await readPluginLayers(db, reader, pluginId);
  const stored = read.get(pluginId);

  return stored === undefined ? null : resolvedOf(pluginId, stored);
};

const missing = (pluginId: string) => notFound(`No plugin ${pluginId} in this workspace.`);

/** One of a workspace plugin's actions, as the reader's layers resolve the plugin. */
export const findWorkspaceAction = async (
  reader: Pick<WorkspaceContext, "workspaceId" | "userId">,
  pluginId: string,
  actionId: string,
) => {
  const plugin = await requireResolved(reader, pluginId);

  const action = plugin.manifest.actions.find(({ id }) => id === actionId);

  if (action === undefined) {
    throw notFound(`${plugin.manifest.name} has no action "${actionId}".`);
  }

  return action;
};

/** The profile a `<pluginId>/<id>` names, as the reader's layers resolve it, with its plugin's name; null when none does. */
export const findWorkspaceProfile = async (
  reader: Pick<WorkspaceContext, "workspaceId" | "userId">,
  ref: string,
) => {
  const [pluginId, profileId] = ref.split("/");

  if (pluginId === undefined || profileId === undefined) {
    return null;
  }

  const plugin = await resolveOne(reader, pluginId);
  const profile = plugin?.manifest.profiles.find(({ id }) => id === profileId);

  return plugin === null || profile === undefined
    ? null
    : { id: ref, plugin: plugin.manifest.name, profile };
};

/** The same, refusing a ref no profile answers to. */
export const requireWorkspaceProfile = async (
  reader: Pick<WorkspaceContext, "workspaceId" | "userId">,
  ref: string,
) => {
  const found = await findWorkspaceProfile(reader, ref);

  if (found === null) {
    throw badRequest(`No profile is named ${ref}: plugins_list gives each plugin's profiles.`);
  }

  return found;
};

const requireResolved = async (
  reader: Pick<WorkspaceContext, "workspaceId" | "userId">,
  pluginId: string,
) => {
  const resolved = await resolveOne(reader, pluginId);

  if (resolved === null) {
    throw missing(pluginId);
  }

  return resolved;
};

const detailOf = ({ id, manifest, updatedAt, version }: ResolvedWorkspacePlugin) => ({
  ...manifest,
  id,
  origin: "workspace" as const,
  updatedAt: updatedAt.toISOString(),
  version,
});

const toWorkspacePluginSummary = (plugin: ResolvedWorkspacePlugin) =>
  workspacePluginSummarySchema.parse({
    ...detailOf(plugin),
    skills: plugin.manifest.skills.map(({ description, id, scope }) => ({
      description,
      id,
      scope,
    })),
  });

const MAX_SESSION_INSTRUCTIONS_CHARS = 4000;

/** Each plugin's instructions under its name, as the reader's layers resolve them; "" with none. */
export const workspaceInstructions = async (
  reader: Pick<WorkspaceContext, "workspaceId" | "userId">,
) => {
  const plugins = await resolveWorkspacePlugins(reader);

  const sections = plugins.flatMap(({ manifest }) =>
    manifest.instructions === null ? [] : [`## ${manifest.name}\n\n${manifest.instructions}`],
  );

  return truncate(sections.join("\n\n"), MAX_SESSION_INSTRUCTIONS_CHARS);
};

const CODE_SKILL_NAMES: ReadonlySet<string> = new Set(SKILLS.map(({ name }) => name));

const skillOwners = (plugins: readonly ResolvedWorkspacePlugin[]) => {
  const owners = new Map<string, string>();

  for (const { id, manifest } of plugins) {
    for (const skill of manifest.skills) {
      if (!CODE_SKILL_NAMES.has(skill.id) && !owners.has(skill.id)) {
        owners.set(skill.id, id);
      }
    }
  }

  return owners;
};

/** The skills workspace plugins add, as the reader's layers resolve them; a name taken already stays its first owner's. */
export const workspaceSkills = async (reader: Pick<WorkspaceContext, "workspaceId" | "userId">) => {
  const plugins = await resolveWorkspacePlugins(reader);
  const owners = skillOwners(plugins);

  return plugins.flatMap(({ id, manifest }) =>
    manifest.skills.filter((skill) => owners.get(skill.id) === id),
  );
};

const skillDiagnostics = (
  plugin: ResolvedWorkspacePlugin,
  plugins: readonly ResolvedWorkspacePlugin[],
) => {
  const owners = skillOwners(plugins);

  return plugin.manifest.skills.flatMap((skill, index) => {
    const owner = owners.get(skill.id);

    if (owner === plugin.id) {
      return [];
    }

    const message =
      owner === undefined
        ? `The app has a skill named ${skill.id}, so agents get that one: rename this one`
        : `${plugins.find(({ id }) => id === owner)?.manifest.name ?? owner} has a skill named ${skill.id} already, so agents get that one: rename this one`;

    return [{ message, path: `skills[${index}].id` }];
  });
};

export const listWorkspacePlugins = async (workspace: WorkspaceContext) => {
  const plugins = await resolveWorkspacePlugins(workspace);

  return plugins.map(toWorkspacePluginSummary);
};

export const getWorkspacePlugin = async (workspace: WorkspaceContext, pluginId: string) => {
  const plugins = await resolveWorkspacePlugins(workspace);
  const resolved = plugins.find((plugin) => plugin.id === pluginId);

  if (!resolved) {
    throw missing(pluginId);
  }

  return {
    ...detailOf(resolved),
    diagnostics: [
      ...workspacePluginDiagnostics(resolved.manifest, accessAt),
      ...skillDiagnostics(resolved, plugins),
    ],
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

const assertStillWorkable = (pluginId: string, value: JsonValue) => {
  const manifest = storedManifestOf(pluginId, value);

  const diagnostics = manifest === null ? [] : workspacePluginDiagnostics(manifest, accessAt);

  if (manifest === null || diagnostics.length > 0) {
    throw unworkable(manifest?.name ?? pluginId, diagnostics);
  }
};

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

const workableManifest = (manifest: JsonObject) => {
  const checked = checkWorkspacePluginManifest(manifest, accessAt);

  if (!checked.ok) {
    const name = z.string().trim().min(1).safeParse(manifest.name).data ?? "The plugin";
    throw unworkable(name, checked.diagnostics);
  }

  const taken = checked.manifest.skills.flatMap(({ id }, index) =>
    CODE_SKILL_NAMES.has(id)
      ? [
          {
            message: `The app has a skill named ${id}: pick another id`,
            path: `skills[${index}].id`,
          },
        ]
      : [],
  );

  if (taken.length > 0) {
    throw unworkable(checked.manifest.name, taken);
  }

  const { fields, objects, views, ...plugin } = checked.manifest;

  return {
    id: checked.manifest.id,
    setup: { fields, objects, views } satisfies TemplateSetup,
    value: jsonObjectSchema.parse(plugin),
    whole: jsonObjectSchema.parse(checked.manifest),
  };
};

const withoutSetup = (manifest: JsonObject) => {
  const checked = workableManifest(manifest);

  if (SETUP_KEYS.some((key) => checked.setup[key] !== undefined)) {
    throw badRequest(
      "objects, fields and views are set up when a template is installed for everyone: plugins_install installs it.",
    );
  }

  return checked;
};

export const previewWorkspacePlugin = async (
  workspace: WorkspaceContext,
  { manifest, bindings }: z.infer<typeof previewPluginInput>,
) => {
  const { whole } = workableManifest(
    await bindManifest(db, workspace.workspaceId, manifest, bindings ?? {}),
  );

  return { manifest: whole };
};

const writeMine = async (
  workspace: WorkspaceContext,
  manifest: JsonObject,
  expect: "absent" | "present",
) => {
  const { id, value } = withoutSetup(manifest);

  const { activityIds } = await writeLayers(workspace, targetOf(id), ["me"], (layers) => {
    const shown = shownWorkspacePlugin(layers) !== null;

    if (expect === "absent" && shown) {
      throw conflict(`There is a plugin ${id} already: plugins_update changes it.`);
    }

    if (expect === "present" && !shown) {
      throw missing(id);
    }

    return changeLayer(layers, "me", { set: { [WORKSPACE_PLUGIN_LAYER_PATH]: value } });
  });

  return { activityIds, plugin: toWorkspacePluginSummary(await requireResolved(workspace, id)) };
};

export const createWorkspacePlugin = async (
  workspace: WorkspaceContext,
  input: { manifest: JsonObject },
) => await writeMine(workspace, input.manifest, "absent");

/** Over everyone's, theirs shows instead; one equal to everyone's follows it again. */
export const updateWorkspacePlugin = async (
  workspace: WorkspaceContext,
  input: { manifest: JsonObject },
) => await writeMine(workspace, input.manifest, "present");

/**
 * A template saved for everyone, its setup applied in the same transaction: the one way a template
 * becomes a workspace's, whether a person installs it or a demo is built.
 */
export const installWorkspacePlugin = async (
  workspace: WorkspaceContext,
  { manifest, bindings }: z.infer<typeof previewPluginInput>,
) => {
  const { id, setup, value } = workableManifest(
    await bindManifest(db, workspace.workspaceId, manifest, bindings ?? {}),
  );

  const { activityIds } = await db.transaction(async (tx) => {
    await applyTemplateSetup(tx, workspace.workspaceId, setup);

    return await writeLayersIn(tx, workspace, targetOf(id), ["everyone"], (layers) => {
      if (shownWorkspacePlugin(layers) !== null) {
        throw conflict(`There is a plugin ${id} already: install the template under another id.`);
      }

      return changeLayer(layers, "everyone", { set: { [WORKSPACE_PLUGIN_LAYER_PATH]: value } });
    });
  });

  return { activityIds, plugin: toWorkspacePluginSummary(await requireResolved(workspace, id)) };
};

/** A demo's template, in the transaction that creates the demo's objects; their ids are its bindings. */
export const installDemoTemplate = async (
  executor: DbExecutor,
  workspaceId: string,
  template: { bindings: Record<string, string>; manifest: JsonObject },
) => {
  const { id, setup, value } = workableManifest(
    await bindManifest(executor, workspaceId, template.manifest, template.bindings),
  );

  await applyTemplateSetup(executor, workspaceId, setup);

  await insertEveryoneLayer(executor, workspaceId, targetOf(id), {
    [WORKSPACE_PLUGIN_LAYER_PATH]: value,
  });
};

export const WORKSPACE_PLUGIN_MANIFEST_JSON_SCHEMA: JsonObject = inputJsonSchema(
  workspacePluginManifestSchema,
);

export const saveWorkspacePluginForEveryone = async (
  workspace: WorkspaceContext,
  { pluginId }: { pluginId: string },
) => {
  const { activityIds } = await db.transaction(
    async (tx) =>
      await saveForEveryoneIn(tx, workspace, targetOf(pluginId), {
        promote: [WORKSPACE_PLUGIN_LAYER_PATH],
        paths: (layers, selected) => {
          assertStillWorkable(pluginId, ownManifest(pluginId, layers, "save for everyone"));

          return selected;
        },
      }),
  );

  return {
    activityIds,
    plugin: toWorkspacePluginSummary(await requireResolved(workspace, pluginId)),
  };
};

export const resetWorkspacePlugin = async (
  workspace: WorkspaceContext,
  { pluginId }: { pluginId: string },
) => {
  const { activityIds } = await writeLayers(workspace, targetOf(pluginId), ["me"], (layers) => {
    ownManifest(pluginId, layers, "reset");

    return changeLayer(layers, "me", { reset: [WORKSPACE_PLUGIN_LAYER_PATH] });
  });

  const resolved = await resolveOne(workspace, pluginId);

  return (
    resolved === null
      ? { activityIds, kind: "removed" }
      : { activityIds, kind: "reverted", plugin: toWorkspacePluginSummary(resolved) }
  ) satisfies WorkspacePluginReset;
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

/**
 * Final: undo refuses the entry and every change made to the plugin before. Without everyone's
 * version, another member's own one by the same id is a plugin of theirs, which stays.
 */
export const deleteWorkspacePlugin = async (
  workspace: WorkspaceContext,
  { pluginId }: { pluginId: string },
) => {
  await db.transaction(async (tx) => {
    const { layers } = await lockLayers(tx, workspace, targetOf(pluginId), ["everyone", "me"]);
    const shown = shownWorkspacePlugin(layers);
    const manifest = shown === null ? null : storedManifestOf(pluginId, shown.manifest);

    if (shown === null || manifest === null) {
      throw missing(pluginId);
    }

    const everyones = layers.everyone[WORKSPACE_PLUGIN_LAYER_PATH];

    const named =
      (everyones === undefined ? null : storedManifestOf(pluginId, everyones.value)) ?? manifest;

    await deletePluginLayers(
      tx,
      workspace.workspaceId,
      pluginId,
      shown.version === "mine" ? { userId: workspace.userId } : "all",
    );

    await insertActivity(tx, workspace, [
      {
        body: {
          audience: DELETION_SEEN_BY[shown.version],
          kind: "plugin_deleted",
          name: named.name,
          pluginId,
        },
        objectId: null,
        recordId: null,
      },
    ]);
  });

  return { deleted: true } satisfies { deleted: true };
};
