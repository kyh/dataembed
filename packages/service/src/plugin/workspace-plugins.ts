import { ORPCError } from "@orpc/server";
import { BUILT_IN_WORKSPACE_PLUGINS } from "@repo/bundled-plugins/built-in-workspace-plugins";
import { accessAt } from "@repo/contract";
import { storedIconSchema } from "@repo/contract/icon";
import type { Audience, Layers, LayerTarget } from "@repo/contract/layer/layer-schema";
import { promote, withMine } from "@repo/contract/layer/layers";
import type { TemplateContribution } from "@repo/contract/layout/layout-schema";
import { templateContributionSchema } from "@repo/contract/layout/layout-schema";
import type { WorkspaceAction } from "@repo/contract/plugin/workspace-action";
import { workspaceActionSchema } from "@repo/contract/plugin/workspace-action";
import type {
  previewPluginInput,
  StoredPage,
  StoredPanel,
  WorkspacePluginDiagnostic,
  WorkspacePluginReset,
  WorkspacePluginSummary,
  WorkspacePluginVersion,
  WorkspaceProfile,
  WorkspaceSkill,
} from "@repo/contract/plugin/workspace-plugin-schema";
import {
  checkWorkspacePluginManifest,
  shownWorkspacePlugin,
  storedPageSchema,
  storedPanelSchema,
  WORKSPACE_PLUGIN_LAYER_PATH,
  workspacePluginDiagnostics,
  workspacePluginManifestSchema,
  workspaceProfileSchema,
  workspaceSkillSchema,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { truncate } from "@repo/contract/text";
import type { ThemeContribution } from "@repo/contract/theme/theme-schema";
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
  undoLayerChange,
  writeLayers,
} from "../layer/layers.ts";
import { SKILLS } from "../skill/skills.ts";
import type { ActingContext, WorkspaceContext } from "../workspace/workspace-context.ts";
import { bindManifest } from "./bind-manifest.ts";
import { inputJsonSchema } from "./json-schema.ts";

const targetOf = (pluginId: string) => ({ kind: "plugin", pluginId }) satisfies LayerTarget;

/** Each panel parsed alone, so one out of date drops alone. */
interface StoredManifest {
  actions: WorkspaceAction[];
  description: string;
  icon: WorkspacePluginSummary["icon"];
  instructions: string | null;
  name: string;
  pages: StoredPage[];
  panels: StoredPanel[];
  profiles: WorkspaceProfile[];
  skills: WorkspaceSkill[];
  templates: TemplateContribution[];
  themes: ThemeContribution[];
}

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
  templates: z.array(jsonValueSchema).default([]),
  themes: z.array(jsonValueSchema).default([]),
});

const eachParsed = <T>(
  schema: z.ZodType<T>,
  values: readonly JsonValue[],
  at: (index: number) => string,
) =>
  values.flatMap((value, index) => {
    const parsed = schema.safeParse(value);

    if (!parsed.success) {
      warnUnreadableOnce("workspace-plugins", at(index), parsed.error);
    }

    return parsed.success ? [parsed.data] : [];
  });

const storedManifestOf = (pluginId: string, value: JsonValue) => {
  const identity = storedIdentitySchema.safeParse(value);

  if (!identity.success) {
    warnUnreadableOnce("workspace-plugins", pluginId, identity.error);

    return null;
  }

  const { actions, pages, panels, profiles, skills, templates, themes } = identity.data;

  return {
    ...identity.data,
    actions: eachParsed(workspaceActionSchema, actions, (index) => `${pluginId} actions[${index}]`),
    pages: eachParsed(storedPageSchema, pages, (index) => `${pluginId} pages[${index}]`),
    panels: eachParsed(storedPanelSchema, panels, (index) => `${pluginId} panels[${index}]`),
    profiles: eachParsed(
      workspaceProfileSchema,
      profiles,
      (index) => `${pluginId} profiles[${index}]`,
    ),
    skills: eachParsed(workspaceSkillSchema, skills, (index) => `${pluginId} skills[${index}]`),
    templates: eachParsed(
      templateContributionSchema,
      templates,
      (index) => `${pluginId} templates[${index}]`,
    ),
    themes: eachParsed(themeContributionSchema, themes, (index) => `${pluginId} themes[${index}]`),
  };
};

export interface ResolvedWorkspacePlugin {
  createdAt: Date;
  id: string;
  manifest: StoredManifest;
  updatedAt: Date;
  version: WorkspacePluginVersion;
}

type StoredVersion = Exclude<WorkspacePluginVersion, "built_in">;

const UPDATED_IN = {
  everyone: "everyone",
  mine: "me",
  mine_over_everyone: "me",
} as const satisfies Record<StoredVersion, Audience>;

const DELETION_SEEN_BY = {
  everyone: "everyone",
  mine: "me",
  mine_over_everyone: "everyone",
} as const satisfies Record<StoredVersion, Audience>;

const SHIPPED_AT = new Date(0);

const builtInOf = (value: JsonValue) => {
  const checked = checkWorkspacePluginManifest(value, accessAt);

  if (!checked.ok) {
    throw new Error(
      `A built-in workspace plugin doesn't check: ${checked.diagnostics.map(({ message, path }) => `${path}: ${message}`).join("; ")}`,
    );
  }

  const { id } = checked.manifest;
  const manifest = storedManifestOf(id, jsonObjectSchema.parse(checked.manifest));

  if (manifest === null) {
    throw new Error(`The built-in workspace plugin ${id} doesn't read back`);
  }

  return {
    createdAt: SHIPPED_AT,
    id,
    manifest,
    updatedAt: SHIPPED_AT,
    version: "built_in",
  } satisfies ResolvedWorkspacePlugin;
};

const BUILT_IN = new Map(
  BUILT_IN_WORKSPACE_PLUGINS.map((value) => {
    const plugin = builtInOf(jsonValueSchema.parse(value));

    return [plugin.id, plugin] as const;
  }),
);

const builtInRefusal = ({ id, manifest }: ResolvedWorkspacePlugin, verb: string) =>
  badRequest(
    `${manifest.name} (${id}) is built in, the same in every workspace: nothing can ${verb} it. Copy its manifest under an id of your own (plugins_create) and change the copy.`,
  );

const refuseBuiltIn = (pluginId: string, verb: string) => {
  const builtIn = BUILT_IN.get(pluginId);

  if (builtIn !== undefined) {
    throw builtInRefusal(builtIn, verb);
  }
};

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

  const own = [...stored]
    .filter(([id]) => !BUILT_IN.has(id))
    .flatMap(([id, layers]) => resolvedOf(id, layers) ?? [])
    .toSorted(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() || Number(a.id > b.id) - Number(a.id < b.id),
    );

  return [...BUILT_IN.values(), ...own];
};

const resolveOne = async (
  reader: Pick<ActingContext, "workspaceId" | "userId">,
  pluginId: string,
) => {
  const builtIn = BUILT_IN.get(pluginId);

  if (builtIn !== undefined) {
    return builtIn;
  }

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
  const plugin = await resolveOne(reader, pluginId);

  if (plugin === null) {
    throw missing(pluginId);
  }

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

const toWorkspacePluginSummary = ({ id, manifest, updatedAt, version }: ResolvedWorkspacePlugin) =>
  ({
    actions: manifest.actions,
    description: manifest.description,
    icon: manifest.icon,
    id,
    instructions: manifest.instructions,
    name: manifest.name,
    origin: "workspace",
    pages: manifest.pages.map(({ body, ...declaration }) => ({
      ...declaration,
      body: body.kind === "spec" ? { kind: "spec" } : { calls: body.calls, kind: "frame" },
    })),
    panels: manifest.panels.map(({ body, ...declaration }) => ({
      ...declaration,
      body: body.kind === "spec" ? { kind: "spec" } : { calls: body.calls, kind: "frame" },
    })),
    profiles: manifest.profiles,
    skills: manifest.skills.map((skill) => ({
      description: skill.description,
      id: skill.id,
      scope: skill.scope,
    })),
    templates: manifest.templates,
    themes: manifest.themes,
    updatedAt: updatedAt.toISOString(),
    version,
  }) satisfies WorkspacePluginSummary;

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
  const [resolved, plugins] = await Promise.all([
    requireResolved(workspace, pluginId),
    resolveWorkspacePlugins(workspace),
  ]);

  return {
    ...toWorkspacePluginSummary(resolved),
    diagnostics: [
      ...workspacePluginDiagnostics(resolved.manifest, accessAt),
      ...skillDiagnostics(resolved, plugins),
    ],
    pages: resolved.manifest.pages,
    panels: resolved.manifest.panels,
    skills: resolved.manifest.skills,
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

  return { id: checked.manifest.id, value: jsonObjectSchema.parse(checked.manifest) };
};

export const previewWorkspacePlugin = async (
  workspace: WorkspaceContext,
  { manifest, bindings }: z.infer<typeof previewPluginInput>,
) => {
  const { id, value } = workableManifest(
    await bindManifest(workspace.workspaceId, manifest, bindings ?? {}),
  );

  refuseBuiltIn(id, "take its id");

  return { manifest: value };
};

const writeMine = async (
  workspace: WorkspaceContext,
  manifest: JsonObject,
  expect: "absent" | "present",
) => {
  const { id, value } = workableManifest(manifest);
  refuseBuiltIn(id, expect === "absent" ? "take its id" : "change");

  const { activityIds } = await writeLayers(workspace, targetOf(id), ["me"], (layers) => {
    const shown = shownWorkspacePlugin(layers) !== null;

    if (expect === "absent" && shown) {
      throw conflict(`There is a plugin ${id} already: plugins_update changes it.`);
    }

    if (expect === "present" && !shown) {
      throw missing(id);
    }

    return { ...layers, me: withMine(layers, { set: { [WORKSPACE_PLUGIN_LAYER_PATH]: value } }) };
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
 * A sample's plugin, saved for everyone in the transaction that builds the sample: its manifest was
 * checked when the registry loaded. A workspace that has one by its id already keeps its own.
 */
export const installSamplePlugin = async (
  executor: DbExecutor,
  workspaceId: string,
  manifest: JsonObject,
) => {
  const parsed = workspacePluginManifestSchema.parse(manifest);

  await insertEveryoneLayer(executor, workspaceId, targetOf(parsed.id), {
    [WORKSPACE_PLUGIN_LAYER_PATH]: jsonObjectSchema.parse(parsed),
  });
};

export const WORKSPACE_PLUGIN_MANIFEST_JSON_SCHEMA: JsonObject = inputJsonSchema(
  workspacePluginManifestSchema,
);

export const saveWorkspacePluginForEveryone = async (
  workspace: WorkspaceContext,
  { pluginId }: { pluginId: string },
) => {
  refuseBuiltIn(pluginId, "save for everyone");

  const { activityIds } = await writeLayers(
    workspace,
    targetOf(pluginId),
    ["everyone", "me"],
    (layers) => {
      assertStillWorkable(pluginId, ownManifest(pluginId, layers, "save for everyone"));

      return promote(layers, [WORKSPACE_PLUGIN_LAYER_PATH]);
    },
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
  refuseBuiltIn(pluginId, "reset");

  const { activityIds } = await writeLayers(workspace, targetOf(pluginId), ["me"], (layers) => {
    ownManifest(pluginId, layers, "reset");

    return { ...layers, me: withMine(layers, { reset: [WORKSPACE_PLUGIN_LAYER_PATH] }) };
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
  refuseBuiltIn(pluginId, "delete");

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
