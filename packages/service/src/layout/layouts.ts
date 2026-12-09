import { resolveFieldRefs, sanitizeFieldRefs } from "@repo/contract/field/field-ref";
import type {
  Audience,
  LayerEntries,
  Layers,
  LayerTarget,
} from "@repo/contract/layer/layer-schema";
import { liveMine, promote, valuesOf, withEveryone, withMine } from "@repo/contract/layer/layers";
import { applyLayoutOps } from "@repo/contract/layout/apply-layout-ops";
import { layoutDocOf, layoutValuesOf, promotablePaths } from "@repo/contract/layout/layout-layer";
import type {
  LayoutContributionSummary,
  LayoutDoc,
  LayoutOp,
  LayoutTarget,
  SaveLayoutForEveryoneInput,
  TemplateSummary,
  UpdateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import {
  isCustomized,
  LAYOUT_PAGE_MESSAGE,
  layoutPageOf,
} from "@repo/contract/layout/layout-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { resolveLayout, UNPLACED_ORDER } from "@repo/contract/layout/resolve-layout";
import { resolveTemplate } from "@repo/contract/layout/resolve-template";
import type { PanelDeclaration } from "@repo/contract/plugin/manifest-schema";
import type { LayoutSurface } from "@repo/contract/plugin/places";
import { placesOf } from "@repo/contract/plugin/places";
import type { WhenFacts } from "@repo/contract/plugin/when";
import { contributionStateOf, whenFactsOf } from "@repo/contract/plugin/when";
import type { ThemeSummary } from "@repo/contract/theme/theme-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import { db } from "@repo/db/drizzle-client";

import { badRequest, firstIssueText } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { fieldRefRefusal } from "../field/field-refs.ts";
import { readLayers, writeLayers } from "../layer/layers.ts";
import { loadFieldRows, requireObjectRow } from "../object/metadata.ts";
import type { ObjectRow } from "../object/object-dto.ts";
import { requireKey } from "../object/object-key.ts";
import type { PluginAvailability } from "../plugin/availability.ts";
import { loadPluginAvailability } from "../plugin/availability.ts";
import type { PluginRegistry, RegisteredPanel } from "../plugin/registry.ts";
import { registryOf } from "../plugin/registry.ts";
import type { ResolvedWorkspacePlugin } from "../plugin/workspace-plugins.ts";
import { resolveWorkspacePlugins } from "../plugin/workspace-plugins.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";

interface LayoutOptions {
  registry?: PluginRegistry;
}

type Page =
  | { object: ObjectRow; surface: "record" }
  | { object: null; surface: Exclude<LayoutSurface, "record"> };

type Target = Page & { fields: readonly FieldRow[] };

const panelOptionsParser = (registry: PluginRegistry, fields: readonly FieldRow[]) =>
  ((id, options) => {
    const panel = registry.panels.get(id);
    const schema = panel?.declaration.options;

    if (!panel || !schema) {
      return options === undefined || Object.keys(options).length === 0
        ? { ok: true, options: {} }
        : { message: "It takes no options.", ok: false };
    }

    const parsed = schema.safeParse(sanitizeFieldRefs(options ?? {}, panel.fieldRefs, fields));

    if (!parsed.success) {
      return { message: firstIssueText(parsed.error), ok: false };
    }

    return { ok: true, options: jsonObjectSchema.parse(parsed.data) };
  }) satisfies OptionsParser;

const pageOf = async (workspace: WorkspaceContext, input: LayoutTarget) => {
  const page = layoutPageOf(input);

  if (page === null) {
    throw badRequest(`${LAYOUT_PAGE_MESSAGE}.`);
  }

  if (page.surface !== "record") {
    return { object: null, surface: page.surface };
  }

  const row = await requireObjectRow(db, workspace.workspaceId, page.object);
  requireKey(row);

  return { object: row, surface: page.surface };
};

const defaultOf = (declaration: Pick<PanelDeclaration, "default" | "place">) => ({
  order: declaration.default?.order ?? UNPLACED_ORDER,
  placed: declaration.default !== undefined,
  place: declaration.place,
});

interface ContributionReads {
  availability: PluginAvailability;
  plugins: readonly ResolvedWorkspacePlugin[];
}

const bundledContributionsOf = (
  places: ReadonlySet<string>,
  facts: WhenFacts,
  registry: PluginRegistry,
  availability: PluginAvailability,
) =>
  [...registry.panels.values()].flatMap((panel) =>
    places.has(panel.declaration.place)
      ? [
          {
            default: defaultOf(panel.declaration),
            description: panel.declaration.description ?? null,
            icon: panel.declaration.icon,
            id: panel.id,
            optionsSchema: panel.optionsSchema,
            plugin: {
              id: panel.pluginId,
              name: panel.pluginName,
              origin: "bundled",
              tier: panel.tier,
            },
            rank: panel.rank,
            state: contributionStateOf(
              { on: availability.isOn(panel.pluginId), when: panel.declaration.when },
              facts,
            ),
            title: panel.declaration.title,
          } satisfies LayoutContributionSummary,
        ]
      : [],
  );

const workspaceContributionsOf = (
  places: ReadonlySet<string>,
  facts: WhenFacts,
  registry: PluginRegistry,
  plugins: readonly ResolvedWorkspacePlugin[],
) =>
  plugins.flatMap((plugin, index) =>
    plugin.manifest.panels
      .filter((panel) => places.has(panel.place))
      .map(
        (panel) =>
          ({
            default: defaultOf(panel),
            description: panel.description ?? null,
            icon: panel.icon,
            id: `${plugin.id}/${panel.id}`,
            optionsSchema: null,
            plugin: {
              id: plugin.id,
              name: plugin.manifest.name,
              origin: "workspace",
            },
            rank: registry.plugins.size + index,
            state: contributionStateOf({ on: true, when: panel.when }, facts),
            title: panel.title,
          }) satisfies LayoutContributionSummary,
      ),
  );

const contributionsOf = (
  target: Target,
  registry: PluginRegistry,
  { availability, plugins }: ContributionReads,
) => {
  const places: ReadonlySet<string> = new Set(placesOf(target.surface));
  const facts = whenFactsOf(target.object, target.fields);

  return [
    ...bundledContributionsOf(places, facts, registry, availability),
    ...workspaceContributionsOf(places, facts, registry, plugins),
  ];
};

const themesOf = (plugins: readonly ResolvedWorkspacePlugin[]) =>
  plugins.flatMap((plugin) =>
    plugin.manifest.themes.map(
      (contribution) =>
        ({
          description: contribution.description ?? null,
          id: `${plugin.id}/${contribution.id}`,
          pluginId: plugin.id,
          theme: contribution.theme,
          title: contribution.title,
        }) satisfies ThemeSummary,
    ),
  );

const templateLayoutOf = (layout: Pick<LayoutDoc, "items" | "order"> | undefined) => ({
  items: layout?.items ?? {},
  order: layout?.order ?? {},
});

const templatesOf = (plugins: readonly ResolvedWorkspacePlugin[]) =>
  plugins.flatMap((plugin) =>
    plugin.manifest.templates.map(
      (contribution) =>
        ({
          description: contribution.description ?? null,
          frame: contribution.frame ?? "sidebar",
          id: `${plugin.id}/${contribution.id}`,
          layouts: {
            home: templateLayoutOf(contribution.layouts?.home),
            shell: templateLayoutOf(contribution.layouts?.shell),
          },
          pluginId: plugin.id,
          profile: contribution.profile ?? null,
          theme: contribution.theme ?? null,
          title: contribution.title,
        }) satisfies TemplateSummary,
    ),
  );

const layerTargetOf = (page: Page) =>
  (page.surface === "record"
    ? { kind: "record", objectId: page.object.id }
    : { kind: page.surface }) satisfies LayerTarget;

const docsOf = (layers: Layers) => ({
  everyone: layoutDocOf(valuesOf(layers.everyone)),
  me: layoutDocOf(valuesOf(liveMine(layers))),
});

const toLayout = (
  { contributions, parseOptions, template, templates, target, themes }: OpenTarget,
  layers: Layers,
) => {
  const docs = docsOf(layers);

  const resolved = resolveLayout({
    contributions,
    layers: docs,
    parseOptions,
    template,
    templates,
    surface: target.surface,
    themes,
  });

  const layer = (audience: Audience) => ({
    customized: isCustomized(docs[audience]),
    doc: docs[audience],
  });

  return {
    contributions,
    diagnostics: resolved.diagnostics,
    layers: { everyone: layer("everyone"), me: layer("me") },
    object:
      target.object === null
        ? null
        : {
            id: target.object.id,
            labelPlural: target.object.labelPlural,
            slug: target.object.slug,
          },
    offered: resolved.offered,
    places: resolved.places,
    template: resolved.template,
    templates: resolved.templates,
    surface: target.surface,
    theme: resolved.theme,
    themes: resolved.themes,
  };
};

const openPage = async (workspace: WorkspaceContext, page: Page, options: LayoutOptions) => {
  const registry = registryOf(options);

  const [fields, availability, plugins, shell] = await Promise.all([
    page.object === null ? [] : loadFieldRows(db, workspace.workspaceId, page.object.id),
    loadPluginAvailability(workspace.workspaceId, { registry }),
    resolveWorkspacePlugins(workspace),
    page.surface === "home" ? readLayers(db, workspace, { kind: "shell" }) : null,
  ]);

  const target: Target = { ...page, fields };
  const templates = templatesOf(plugins);

  return {
    contributions: contributionsOf(target, registry, { availability, plugins }),
    parseOptions: panelOptionsParser(registry, fields),
    registry,
    template: shell === null ? null : resolveTemplate({ picks: docsOf(shell), templates }).template,
    templates: target.surface === "shell" ? templates : [],
    target,
    themes: target.surface === "shell" ? themesOf(plugins) : [],
  };
};

type OpenTarget = Awaited<ReturnType<typeof openPage>>;

export const getLayout = async (
  workspace: WorkspaceContext,
  input: LayoutTarget,
  options: LayoutOptions = {},
) => {
  const page = await pageOf(workspace, input);

  const [opened, layers] = await Promise.all([
    openPage(workspace, page, options),
    readLayers(db, workspace, layerTargetOf(page)),
  ]);

  return { layout: toLayout(opened, layers) };
};

const withFieldIds = (ops: readonly LayoutOp[], target: Target, registry: PluginRegistry) =>
  ops.map((op, index) => {
    const panel: RegisteredPanel | undefined =
      op.op === "configure" ? registry.panels.get(op.id) : undefined;

    if (op.op !== "configure" || !panel) {
      return op;
    }

    const resolved = resolveFieldRefs(op.options, panel.fieldRefs, target.fields);

    if (!resolved.ok) {
      const ref = panel.fieldRefs.get(resolved.key);
      const owner = target.object?.labelPlural ?? "This page";
      throw badRequest(`ops[${index}] (configure): ${fieldRefRefusal(resolved, ref, owner)}`);
    }

    return { ...op, options: resolved.options };
  });

const opsChange = (
  { contributions, parseOptions, template, templates, target, themes }: OpenTarget,
  layers: Layers,
  audience: Audience,
  ops: readonly LayoutOp[],
) => {
  const docs = docsOf(layers);

  const applied = applyLayoutOps({
    audience,
    contributions,
    layers: docs,
    ops,
    parseOptions,
    template,
    templates,
    surface: target.surface,
    themes,
  });

  if (!applied.ok) {
    throw badRequest(applied.message);
  }

  const before = layoutValuesOf(docs[audience]);
  const after = layoutValuesOf(applied.doc);

  return {
    reset: Object.keys(before).filter((path) => !Object.hasOwn(after, path)),
    set: after,
  };
};

export const updateLayout = async (
  workspace: WorkspaceContext,
  input: UpdateLayoutInput,
  options: LayoutOptions = {},
) => {
  const opened = await openPage(workspace, await pageOf(workspace, input), options);
  const ops = withFieldIds(input.ops, opened.target, opened.registry);

  const { activityIds, after } = await writeLayers(
    workspace,
    layerTargetOf(opened.target),
    ["me"],
    (layers) => ({ ...layers, me: withMine(layers, opsChange(opened, layers, "me", ops)) }),
  );

  return {
    activityIds,
    layout: toLayout(opened, after),
  };
};

const promotedPaths = (layers: Layers, promoted: true | readonly string[]) =>
  promoted === true ? undefined : promotablePaths(liveMine(layers), promoted);

export const saveLayoutForEveryone = async (
  workspace: WorkspaceContext,
  input: SaveLayoutForEveryoneInput,
  options: LayoutOptions = {},
) => {
  const opened = await openPage(workspace, await pageOf(workspace, input), options);
  const ops = withFieldIds(input.ops ?? [], opened.target, opened.registry);
  const writes: Audience[] = input.promote === undefined ? ["everyone"] : ["everyone", "me"];

  const { activityIds, after } = await writeLayers(
    workspace,
    layerTargetOf(opened.target),
    writes,
    (layers) => {
      const promoted =
        input.promote === undefined
          ? layers
          : promote(layers, promotedPaths(layers, input.promote));

      if (ops.length === 0) {
        return promoted;
      }

      const everyone: LayerEntries = withEveryone(
        promoted.everyone,
        opsChange(opened, promoted, "everyone", ops),
      );

      return { everyone, me: promoted.me };
    },
  );

  return {
    activityIds,
    layout: toLayout(opened, after),
  };
};
