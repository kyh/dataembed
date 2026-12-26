import {
  presentFieldRefs,
  resolveFieldRefs,
  sanitizeFieldRefs,
} from "@repo/contract/field/field-ref";
import type { Audience, Layers, LayerTarget } from "@repo/contract/layer/layer-schema";
import { changeLayer, liveMine, valuesOf } from "@repo/contract/layer/layers";
import { applyLayoutOps } from "@repo/contract/layout/apply-layout-ops";
import { layoutDocOf, layoutValuesOf, promotablePaths } from "@repo/contract/layout/layout-layer";
import type {
  LayoutContributionSummary,
  LayoutDoc,
  LayoutOp,
  LayoutTarget,
  SaveLayoutForEveryoneInput,
  UpdateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import {
  isCustomized,
  LAYOUT_PAGE_MESSAGE,
  layoutPageOf,
} from "@repo/contract/layout/layout-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { resolveLayout, UNPLACED_ORDER } from "@repo/contract/layout/resolve-layout";
import type { PanelDeclaration } from "@repo/contract/plugin/manifest-schema";
import type { LayoutSurface } from "@repo/contract/plugin/places";
import { placesOf } from "@repo/contract/plugin/places";
import type { WhenFacts } from "@repo/contract/plugin/when";
import { contributionStateOf, whenFactsOf } from "@repo/contract/plugin/when";
import { BASE_THEME } from "@repo/contract/theme/resolve-theme";
import type { ThemeSummary } from "@repo/contract/theme/theme-schema";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";

import { badRequest, firstIssueText } from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { fieldRefRefusal } from "../field/field-refs.ts";
import { readLayers, saveForEveryoneIn, writeLayers } from "../layer/layers.ts";
import { loadFieldRows, requireObjectRow } from "../object/metadata.ts";
import type { ObjectRow } from "../object/object-dto.ts";
import { requireKey } from "../object/object-key.ts";
import type { PluginAvailability } from "../plugin/availability.ts";
import { loadPluginAvailability } from "../plugin/availability.ts";
import type { PluginRegistry, RegisteredPanel } from "../plugin/registry.ts";
import { registryOf } from "../plugin/registry.ts";
import type { ResolvedWorkspacePlugin } from "../plugin/workspace-plugins.ts";
import { resolveWorkspacePlugins } from "../plugin/workspace-plugins.ts";
import type {
  ConfigWriter,
  OpenedWorkspace,
  WorkspaceContext,
} from "../workspace/workspace-context.ts";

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

const pageOf = async (
  workspace: ConfigWriter | OpenedWorkspace,
  input: LayoutTarget,
  executor: DbExecutor = db,
) => {
  const page = layoutPageOf(input);

  if (page === null) {
    throw badRequest(`${LAYOUT_PAGE_MESSAGE}.`);
  }

  if (page.surface !== "record") {
    return { object: null, surface: page.surface };
  }

  const row = await requireObjectRow(executor, workspace.workspaceId, page.object);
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
  visited: boolean;
}

const bundledContributionsOf = (
  places: ReadonlySet<string>,
  facts: WhenFacts,
  registry: PluginRegistry,
  { availability, visited }: ContributionReads,
) =>
  [...registry.panels.values()].flatMap((panel) =>
    places.has(panel.declaration.place) && !(visited && panel.declaration.membersOnly === true)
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

const contributionsOf = (target: Target, registry: PluginRegistry, reads: ContributionReads) => {
  const places: ReadonlySet<string> = new Set(placesOf(target.surface));
  const facts = whenFactsOf(target.object, target.fields);

  return [
    ...bundledContributionsOf(places, facts, registry, reads),
    ...workspaceContributionsOf(places, facts, registry, reads.plugins),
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

const layerTargetOf = (page: Page) =>
  (page.surface === "record"
    ? { kind: "record", objectId: page.object.id }
    : { kind: page.surface }) satisfies LayerTarget;

const docsOf = (layers: Layers) => ({
  everyone: layoutDocOf(valuesOf(layers.everyone)),
  me: layoutDocOf(valuesOf(liveMine(layers))),
});

const toLayout = ({ contributions, parseOptions, target, themes }: OpenTarget, layers: Layers) => {
  const docs = docsOf(layers);

  const resolved = resolveLayout({
    contributions,
    layers: docs,
    parseOptions,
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
    surface: target.surface,
    theme: resolved.theme,
    themes: resolved.themes,
  };
};

const openPage = async (
  workspace: ConfigWriter | OpenedWorkspace,
  page: Page,
  options: LayoutOptions,
  executor: DbExecutor = db,
) => {
  const registry = registryOf(options);

  const [fields, availability, plugins] = await Promise.all([
    page.object === null ? [] : loadFieldRows(executor, workspace.workspaceId, page.object.id),
    loadPluginAvailability(workspace.workspaceId, { executor, registry }),
    resolveWorkspacePlugins(workspace, executor),
  ]);

  const target: Target = { ...page, fields };

  return {
    contributions: contributionsOf(target, registry, {
      availability,
      plugins,
      visited: "role" in workspace && workspace.role === "visitor",
    }),
    parseOptions: panelOptionsParser(registry, fields),
    registry,
    target,
    themes: target.surface === "shell" ? [BASE_THEME, ...themesOf(plugins)] : [],
  };
};

type OpenTarget = Awaited<ReturnType<typeof openPage>>;

export const getLayout = async (
  workspace: OpenedWorkspace,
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
  { contributions, parseOptions, target, themes }: OpenTarget,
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

const editLayout = async (
  workspace: WorkspaceContext,
  input: SaveLayoutForEveryoneInput,
  audience: Audience,
  options: LayoutOptions,
) => {
  const opened = await openPage(workspace, await pageOf(workspace, input), options);
  const target = layerTargetOf(opened.target);
  const ops = withFieldIds(input.ops ?? [], opened.target, opened.registry);

  const edit = (layers: Layers) =>
    ops.length === 0
      ? layers
      : changeLayer(layers, audience, opsChange(opened, layers, audience, ops));

  const { activityIds, after } =
    audience === "me"
      ? await writeLayers(workspace, target, ["me"], edit)
      : await db.transaction(
          async (tx) =>
            await saveForEveryoneIn(tx, workspace, target, {
              promote: input.promote,
              paths: (layers, selected) => promotablePaths(liveMine(layers), selected),
              edit,
            }),
        );

  return { activityIds, layout: toLayout(opened, after) };
};

export const updateLayout = async (
  workspace: WorkspaceContext,
  input: UpdateLayoutInput,
  options: LayoutOptions = {},
) => await editLayout(workspace, input, "me", options);

export const saveLayoutForEveryone = async (
  workspace: WorkspaceContext,
  input: SaveLayoutForEveryoneInput,
  options: LayoutOptions = {},
) => await editLayout(workspace, input, "everyone", options);

/** Everyone's arrangement of a page as a workspace document holds it: options' fields by slug. */
export const everyoneLayoutOf = async (workspace: WorkspaceContext, input: LayoutTarget) => {
  const page = await pageOf(workspace, input);

  const [opened, layers] = await Promise.all([
    openPage(workspace, page, {}),
    readLayers(db, { userId: null, workspaceId: workspace.workspaceId }, layerTargetOf(page)),
  ]);

  const doc = layoutDocOf(valuesOf(layers.everyone));
  const slugs = new Map(opened.target.fields.map((field) => [field.id, field.slug]));

  const items = Object.fromEntries(
    Object.entries(doc.items).map(([id, item]) => {
      const panel = opened.registry.panels.get(id);

      return [
        id,
        item.options === undefined || !panel
          ? item
          : {
              ...item,
              options: presentFieldRefs(item.options, panel.fieldRefs, (fieldId) =>
                slugs.get(fieldId),
              ),
            },
      ];
    }),
  );

  return { ...doc, items };
};

const checkedItems = (opened: OpenTarget, items: LayoutDoc["items"]) => {
  const known = new Set(opened.contributions.map((contribution) => contribution.id));

  return Object.fromEntries(
    Object.entries(items).map(([id, item]) => {
      if (!known.has(id)) {
        throw badRequest(`This page has no section ${id}.`);
      }

      if (item.options === undefined) {
        return [id, item];
      }

      const panel = opened.registry.panels.get(id);

      const resolved = panel
        ? resolveFieldRefs(item.options, panel.fieldRefs, opened.target.fields)
        : { ok: true as const, options: item.options };

      if (!resolved.ok) {
        const owner = opened.target.object?.labelPlural ?? "This page";
        throw badRequest(
          `${id}: ${fieldRefRefusal(resolved, panel?.fieldRefs.get(resolved.key), owner)}`,
        );
      }

      const parsed = opened.parseOptions(id, resolved.options);

      if (!parsed.ok) {
        throw badRequest(`${id}: ${parsed.message}`);
      }

      return [id, { ...item, options: parsed.options }];
    }),
  );
};

/**
 * Sets everyone's arrangement of a page to a document's. Given sections replace everyone's whole
 * arrangement, theme included; a theme alone changes only the theme.
 */
export const replaceEveryoneLayout = async (
  workspace: ConfigWriter,
  input: LayoutTarget,
  { sections, theme }: { sections?: Pick<LayoutDoc, "items" | "order">; theme?: string },
  executor: DbExecutor = db,
) => {
  const page = await pageOf(workspace, input, executor);
  const opened = await openPage(workspace, page, {}, executor);

  if (theme !== undefined && !opened.themes.some((offered) => offered.id === theme)) {
    throw badRequest(
      `There is no theme ${theme}: a workspace plugin's themes are <pluginId>/<id>.`,
    );
  }

  const values = {
    ...(sections !== undefined &&
      layoutValuesOf({ items: checkedItems(opened, sections.items), order: sections.order })),
    ...(theme !== undefined && layoutValuesOf({ items: {}, order: {}, theme })),
  };

  return await executor.transaction(
    async (tx) =>
      await saveForEveryoneIn(tx, workspace, layerTargetOf(page), {
        paths: () => [],
        edit: (layers) =>
          changeLayer(layers, "everyone", {
            reset:
              sections === undefined
                ? []
                : Object.keys(layers.everyone).filter((path) => !Object.hasOwn(values, path)),
            set: values,
          }),
      }),
  );
};
