import { resolveAttributeRefs, sanitizeAttributeRefs } from "@repo/contract/field/field-ref";
import { jsonObjectSchema } from "@repo/contract/value/value-schema";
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
  LayoutContributionInfo,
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
import type { LayoutSurface } from "@repo/contract/plugin/slots";
import { slotsOf } from "@repo/contract/plugin/slots";
import type { WhenFacts } from "@repo/contract/plugin/when";
import { contributionStateOf, whenFactsOf } from "@repo/contract/plugin/when";
import { db } from "@repo/db/drizzle-client";

import type { PluginAvailability } from "../plugin/availability";
import { loadPluginAvailability } from "../plugin/availability";
import type { PluginRegistry, RegisteredPanel } from "../plugin/registry";
import { registryOf } from "../plugin/registry";
import type { ResolvedWorkspacePlugin } from "../plugin/workspace-plugins";
import { resolveWorkspacePlugins } from "../plugin/workspace-plugins";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { attributeRefRefusal } from "../field/field-refs";
import type { AttributeRow } from "../field/field-dto";
import type { ObjectRow } from "../object/object-dto";
import { badRequest, firstIssueText } from "../errors";
import { readLayers, writeLayers } from "../layer/layers";
import { loadAttributeRows, requireObjectRow } from "../object/metadata";
import { requireKey } from "../object/object-key";

interface LayoutOptions {
  registry?: PluginRegistry;
}

type Page =
  | { object: ObjectRow; surface: "record" }
  | { object: null; surface: Exclude<LayoutSurface, "record"> };

type Target = Page & { attributes: readonly AttributeRow[] };

const panelOptionsParser = (registry: PluginRegistry, attributes: readonly AttributeRow[]) =>
  ((id, options) => {
    const panel = registry.panels.get(id);
    const schema = panel?.declaration.options;

    if (!panel || !schema) {
      return options === undefined || Object.keys(options).length === 0
        ? { ok: true, options: {} }
        : { message: "It takes no options.", ok: false };
    }

    const parsed = schema.safeParse(
      sanitizeAttributeRefs(options ?? {}, panel.attributeRefs, attributes),
    );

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

const defaultOf = (declaration: Pick<PanelDeclaration, "default" | "slot">) => ({
  order: declaration.default?.order ?? UNPLACED_ORDER,
  placed: declaration.default !== undefined,
  slot: declaration.slot,
});

interface ContributionReads {
  availability: PluginAvailability;
  plugins: readonly ResolvedWorkspacePlugin[];
}

const bundledContributionsOf = (
  slots: ReadonlySet<string>,
  facts: WhenFacts,
  registry: PluginRegistry,
  availability: PluginAvailability,
) =>
  [...registry.panels.values()].flatMap((panel) =>
    slots.has(panel.declaration.slot)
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
          } satisfies LayoutContributionInfo,
        ]
      : [],
  );

const workspaceContributionsOf = (
  slots: ReadonlySet<string>,
  facts: WhenFacts,
  registry: PluginRegistry,
  plugins: readonly ResolvedWorkspacePlugin[],
) =>
  plugins.flatMap((plugin, index) =>
    plugin.manifest.panels
      .filter((panel) => slots.has(panel.slot))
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
          }) satisfies LayoutContributionInfo,
      ),
  );

const contributionsOf = (
  target: Target,
  registry: PluginRegistry,
  { availability, plugins }: ContributionReads,
) => {
  const slots: ReadonlySet<string> = new Set(slotsOf(target.surface));
  const facts = whenFactsOf(target.object, target.attributes);

  return [
    ...bundledContributionsOf(slots, facts, registry, availability),
    ...workspaceContributionsOf(slots, facts, registry, plugins),
  ];
};

const layerTargetOf = (page: Page) =>
  (page.surface === "record"
    ? { kind: "record", objectId: page.object.id }
    : { kind: page.surface }) satisfies LayerTarget;

const docsOf = (layers: Layers) => ({
  everyone: layoutDocOf(valuesOf(layers.everyone)),
  me: layoutDocOf(valuesOf(liveMine(layers))),
});

const toLayout = (
  target: Target,
  contributions: LayoutContributionInfo[],
  layers: Layers,
  parseOptions: OptionsParser,
) => {
  const docs = docsOf(layers);

  const resolved = resolveLayout({
    contributions,
    layers: docs,
    parseOptions,
    surface: target.surface,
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
    slots: resolved.slots,
    surface: target.surface,
  };
};

const openPage = async (workspace: WorkspaceContext, page: Page, options: LayoutOptions) => {
  const registry = registryOf(options);

  const [attributes, availability, plugins] = await Promise.all([
    page.object === null ? [] : loadAttributeRows(db, workspace.workspaceId, page.object.id),
    loadPluginAvailability(workspace.workspaceId, { registry }),
    resolveWorkspacePlugins(workspace),
  ]);

  const target: Target = { ...page, attributes };

  return {
    contributions: contributionsOf(target, registry, { availability, plugins }),
    parseOptions: panelOptionsParser(registry, attributes),
    registry,
    target,
  };
};

type OpenTarget = Awaited<ReturnType<typeof openPage>>;

export const getLayout = async (
  workspace: WorkspaceContext,
  input: LayoutTarget,
  options: LayoutOptions = {},
) => {
  const page = await pageOf(workspace, input);

  const [{ contributions, parseOptions, target }, layers] = await Promise.all([
    openPage(workspace, page, options),
    readLayers(db, workspace, layerTargetOf(page)),
  ]);

  return { layout: toLayout(target, contributions, layers, parseOptions) };
};

const withAttributeIds = (ops: readonly LayoutOp[], target: Target, registry: PluginRegistry) =>
  ops.map((op, index) => {
    const panel: RegisteredPanel | undefined =
      op.op === "configure" ? registry.panels.get(op.id) : undefined;

    if (op.op !== "configure" || !panel) {
      return op;
    }

    const resolved = resolveAttributeRefs(op.options, panel.attributeRefs, target.attributes);

    if (!resolved.ok) {
      const ref = panel.attributeRefs.get(resolved.key);
      const owner = target.object?.labelPlural ?? "This page";
      throw badRequest(`ops[${index}] (configure): ${attributeRefRefusal(resolved, ref, owner)}`);
    }

    return { ...op, options: resolved.options };
  });

const opsChange = (
  { contributions, parseOptions, target }: OpenTarget,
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
  const ops = withAttributeIds(input.ops, opened.target, opened.registry);

  const { activityIds, after } = await writeLayers(
    workspace,
    layerTargetOf(opened.target),
    ["me"],
    (layers) => ({ ...layers, me: withMine(layers, opsChange(opened, layers, "me", ops)) }),
  );

  return {
    activityIds,
    layout: toLayout(opened.target, opened.contributions, after, opened.parseOptions),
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
  const ops = withAttributeIds(input.ops ?? [], opened.target, opened.registry);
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
    layout: toLayout(opened.target, opened.contributions, after, opened.parseOptions),
  };
};
