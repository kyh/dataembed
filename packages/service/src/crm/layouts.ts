import { resolveAttributeRefs, sanitizeAttributeRefs } from "@repo/contract/crm/attribute-ref";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { Audience, LayerFields, Layers, LayerTarget } from "@repo/contract/layer/layer-schema";
import { liveMine, promote, valuesOf, withEveryone, withMine } from "@repo/contract/layer/layers";
import { applyLayoutOps } from "@repo/contract/layout/apply-layout-ops";
import { layoutDocOf, layoutFieldsOf, promotablePaths } from "@repo/contract/layout/layout-layer";
import type {
  Layout,
  LayoutContributionInfo,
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
import type { LayoutSurface } from "@repo/contract/plugin/slots";
import { slotsOf } from "@repo/contract/plugin/slots";
import type { WhenFacts } from "@repo/contract/plugin/when";
import { contributionStateOf, whenFactsOf } from "@repo/contract/plugin/when";
import { db } from "@repo/db/drizzle-client";
import { z } from "zod";

import { loadPluginAvailability } from "../plugins/availability";
import type { PluginRegistry, RegisteredPanel } from "../plugins/registry";
import { registryOf } from "../plugins/registry";
import { resolveWorkspacePlugins } from "../plugins/workspace-plugins";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";
import { attributeRefRefusal } from "./attribute-refs";
import type { AttributeRow, ObjectRow } from "./dto";
import { badRequest } from "./errors";
import { readLayers, writeLayers } from "./layers";
import { loadAttributeRows, requireObjectRow } from "./metadata";
import { requireKey } from "./object-key";

interface LayoutOptions {
  registry?: PluginRegistry;
}

/** A layout's page as read: a record page has its object's row; the shell and home have none. */
type Target = { attributes: readonly AttributeRow[] } & (
  | { object: ObjectRow; surface: "record" }
  | { object: null; surface: Exclude<LayoutSurface, "record"> }
);

const panelOptionsParser =
  (registry: PluginRegistry, attributes: readonly AttributeRow[]): OptionsParser =>
  (id, options) => {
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
      return { message: z.prettifyError(parsed.error), ok: false };
    }
    // Options schemas convert to JSON Schema (the registry checks it), so their output is JSON.
    return { ok: true, options: jsonObjectSchema.parse(parsed.data) };
  };

/** In-process callers are checked again; an object without a key has no record pages. */
const targetOf = async (workspace: WorkspaceContext, input: LayoutTarget): Promise<Target> => {
  const page = layoutPageOf(input);
  if (page === null) {
    throw badRequest(`${LAYOUT_PAGE_MESSAGE}.`);
  }
  if (page.surface !== "record") {
    return { attributes: [], object: null, surface: page.surface };
  }
  const row = await requireObjectRow(db, workspace.organizationId, page.object);
  requireKey(row);
  return {
    attributes: await loadAttributeRows(db, workspace.organizationId, row.id),
    object: row,
    surface: page.surface,
  };
};

const defaultOf = (declaration: Pick<PanelDeclaration, "default" | "slot">) => ({
  order: declaration.default?.order ?? UNPLACED_ORDER,
  placed: declaration.default !== undefined,
  slot: declaration.slot,
});

const bundledContributionsOf = async (
  workspace: WorkspaceContext,
  slots: ReadonlySet<string>,
  facts: WhenFacts,
  registry: PluginRegistry,
): Promise<LayoutContributionInfo[]> => {
  const panels = [...registry.panels.values()].filter((panel) => slots.has(panel.declaration.slot));
  if (panels.length === 0) {
    return [];
  }
  const availability = await loadPluginAvailability(workspace.organizationId, { registry });
  return panels.map((panel): LayoutContributionInfo => ({
    default: defaultOf(panel.declaration),
    description: panel.declaration.description ?? null,
    icon: panel.declaration.icon,
    id: panel.id,
    optionsSchema: panel.optionsSchema,
    plugin: { id: panel.pluginId, name: panel.pluginName, origin: "bundled", tier: panel.tier },
    rank: panel.rank,
    state: contributionStateOf(
      { on: availability.isOn(panel.pluginId), when: panel.declaration.when },
      facts,
    ),
    title: panel.declaration.title,
  }));
};

/** Ranked after bundled plugins, oldest first; never off (no switch), and takes no options. */
const workspaceContributionsOf = async (
  workspace: WorkspaceContext,
  slots: ReadonlySet<string>,
  facts: WhenFacts,
  registry: PluginRegistry,
): Promise<LayoutContributionInfo[]> => {
  const plugins = await resolveWorkspacePlugins(workspace);
  return plugins.flatMap((plugin, index) =>
    plugin.manifest.panels
      .filter((panel) => slots.has(panel.slot))
      .map((panel): LayoutContributionInfo => ({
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
      })),
  );
};

const contributionsOf = async (
  workspace: WorkspaceContext,
  target: Target,
  registry: PluginRegistry,
): Promise<LayoutContributionInfo[]> => {
  const slots: ReadonlySet<string> = new Set(slotsOf(target.surface));
  const facts = whenFactsOf(target.object, target.attributes);
  const [bundled, own] = await Promise.all([
    bundledContributionsOf(workspace, slots, facts, registry),
    workspaceContributionsOf(workspace, slots, facts, registry),
  ]);
  return [...bundled, ...own];
};

const layerTargetOf = (target: Target): LayerTarget =>
  target.surface === "record"
    ? { kind: "record", objectId: target.object.id }
    : { kind: target.surface };

const docsOf = (layers: Layers): Record<Audience, LayoutDoc> => ({
  everyone: layoutDocOf(valuesOf(layers.everyone)),
  me: layoutDocOf(valuesOf(liveMine(layers))),
});

const toLayout = (
  target: Target,
  contributions: LayoutContributionInfo[],
  layers: Layers,
  parseOptions: OptionsParser,
): Layout => {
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

const openTarget = async (
  workspace: WorkspaceContext,
  input: LayoutTarget,
  options: LayoutOptions,
) => {
  const registry = registryOf(options);
  const target = await targetOf(workspace, input);
  return {
    contributions: await contributionsOf(workspace, target, registry),
    parseOptions: panelOptionsParser(registry, target.attributes),
    registry,
    target,
  };
};

type OpenTarget = Awaited<ReturnType<typeof openTarget>>;

export const getLayout = async (
  workspace: WorkspaceContext,
  input: LayoutTarget,
  options: LayoutOptions = {},
): Promise<{ layout: Layout }> => {
  const { contributions, parseOptions, target } = await openTarget(workspace, input, options);
  const layers = await readLayers(db, workspace, layerTargetOf(target));
  return { layout: toLayout(target, contributions, layers, parseOptions) };
};

const withAttributeIds = (
  ops: readonly LayoutOp[],
  target: Target,
  registry: PluginRegistry,
): LayoutOp[] =>
  ops.map((op, index) => {
    const panel: RegisteredPanel | undefined =
      op.op === "configure" ? registry.panels.get(op.id) : undefined;
    if (op.op !== "configure" || !panel) {
      return op;
    }
    const resolved = resolveAttributeRefs(op.options, panel.attributeRefs, target.attributes);
    if (!resolved.ok) {
      const field = panel.attributeRefs.get(resolved.key);
      const owner = target.object?.labelPlural ?? "This page";
      throw badRequest(
        `ops[${index}] (configure): ${attributeRefRefusal(resolved, field, owner, registry)}`,
      );
    }
    return { ...op, options: resolved.options };
  });

/** As a change, so a path the ops leave alone keeps what it holds. */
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
  const before = layoutFieldsOf(docs[audience]);
  const after = layoutFieldsOf(applied.doc);
  return {
    reset: Object.keys(before).filter((path) => !Object.hasOwn(after, path)),
    set: after,
  };
};

export const updateLayout = async (
  workspace: WorkspaceContext,
  input: UpdateLayoutInput,
  options: LayoutOptions = {},
): Promise<{ activityIds: string[]; layout: Layout }> => {
  actingPersonId(workspace);
  const opened = await openTarget(workspace, input, options);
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
): Promise<{ activityIds: string[]; layout: Layout }> => {
  const opened = await openTarget(workspace, input, options);
  const ops = withAttributeIds(input.ops ?? [], opened.target, opened.registry);
  const writes: Audience[] =
    input.promote === undefined || workspace.userId === null ? ["everyone"] : ["everyone", "me"];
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
      const everyone: LayerFields = withEveryone(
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
