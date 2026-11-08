/**
 * Page layouts: reading one (the surface's declared panels, bundled plugins' and the workspace
 * plugins' the reader sees, their states here, and its two layers resolved by the contract's
 * `resolveLayout`), changing the acted-for person's own layer with ops, and saving changes for
 * everyone. Layers are stored as fields (`./layers`), read as documents (`layoutDocOf`).
 */
import { resolveAttributeRefs, sanitizeAttributeRefs } from "@repo/contract/crm/attribute-ref";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import type { Audience, LayerFields, Layers, LayerTarget } from "@repo/contract/layer/layer-schema";
import { liveMine, promote, valuesOf, withEveryone, withMine } from "@repo/contract/layer/layers";
import { applyLayoutOps } from "@repo/contract/layout/apply-layout-ops";
import { layoutDocOf, layoutFieldsOf, promotablePaths } from "@repo/contract/layout/layout-layer";
import type {
  ContributionState,
  Layout,
  LayoutContributionInfo,
  LayoutDoc,
  LayoutOp,
  LayoutTarget,
  SaveLayoutForEveryoneInput,
  UpdateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import { isCustomized } from "@repo/contract/layout/layout-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { resolveLayout, UNPLACED_ORDER } from "@repo/contract/layout/resolve-layout";
import type { PanelDeclaration } from "@repo/contract/plugin/manifest-schema";
import type { LayoutSurface } from "@repo/contract/plugin/slots";
import { slotsOf } from "@repo/contract/plugin/slots";
import type { WhenFacts } from "@repo/contract/plugin/when";
import { whenFactsOf, whenHolds } from "@repo/contract/plugin/when";
import { db } from "@repo/db/drizzle-client";
import { z } from "zod";

import { enabledPluginIds } from "../plugins/installation-store";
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

interface LayoutOptions {
  /** The plugins whose panels make the layouts (tests pass their own); default the app's. */
  registry?: PluginRegistry;
}

/** What a layout is of: its surface, and for a record page the object with its attributes. */
interface Target {
  attributes: readonly AttributeRow[];
  object: ObjectRow | null;
  surface: LayoutSurface;
}

/** A section's options as the record page's attributes allow them, then by its schema. */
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

/**
 * The surface and, for a record page, its object (by id or slug) and attributes. A record page
 * names its object and the others don't (the input checks it; in-process callers are checked
 * again), and an object without a key has no record pages.
 */
const targetOf = async (
  workspace: WorkspaceContext,
  { object, surface }: LayoutTarget,
): Promise<Target> => {
  if ((surface === "record") !== (object !== undefined)) {
    throw badRequest("A record page names its object; the shell and home don't.");
  }
  if (object === undefined) {
    return { attributes: [], object: null, surface };
  }
  const row = await requireObjectRow(db, workspace.organizationId, object);
  if (row.primaryKey === null) {
    throw badRequest(`${row.labelPlural} has no record pages: it has no key.`);
  }
  return {
    attributes: await loadAttributeRows(db, workspace.organizationId, row.id),
    object: row,
    surface,
  };
};

/** Whether a panel can show here: its plugin on, and its `when` holding for the object. */
const stateOf = (
  panel: RegisteredPanel,
  enabled: ReadonlySet<string>,
  facts: WhenFacts,
): ContributionState => {
  if (!enabled.has(panel.pluginId)) {
    return "plugin_off";
  }
  return whenHolds(panel.declaration.when, facts) ? "available" : "not_applicable";
};

/** A panel's default place, as a contribution states it. */
const defaultOf = (declaration: Pick<PanelDeclaration, "default" | "slot">) => ({
  order: declaration.default?.order ?? UNPLACED_ORDER,
  placed: declaration.default !== undefined,
  slot: declaration.slot,
});

/** The bundled panels declared for the surface's slots, with whether each can show here. */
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
  const enabled = await enabledPluginIds(workspace.organizationId, registry);
  return panels.map((panel): LayoutContributionInfo => ({
    default: defaultOf(panel.declaration),
    description: panel.declaration.description ?? null,
    icon: panel.declaration.icon,
    id: panel.id,
    optionsSchema: panel.optionsSchema,
    plugin: { id: panel.pluginId, name: panel.pluginName, origin: "bundled", tier: panel.tier },
    rank: panel.rank,
    state: stateOf(panel, enabled, facts),
    title: panel.declaration.title,
  }));
};

/**
 * The workspace plugins' panels for the surface's slots, as the reader sees each plugin (their
 * own version, else everyone's): ranked after every bundled plugin, oldest first. A workspace
 * plugin is never off, and takes no options.
 */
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
          audience: plugin.audience,
          id: plugin.id,
          name: plugin.manifest.name,
          origin: "workspace",
        },
        rank: registry.plugins.size + index,
        state: whenHolds(panel.when, facts) ? "available" : "not_applicable",
        title: panel.title,
      })),
  );
};

/** The panels declared for the surface's slots, bundled then the workspace's, with their states. */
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

/** A target as layers store it. */
const layerTargetOf = ({ object, surface }: Target): LayerTarget => {
  if (object !== null) {
    return { kind: "record", objectId: object.id };
  }
  if (surface === "record") {
    throw new Error("A record page's target names its object.");
  }
  return { kind: surface };
};

/** Each layer's document: everyone's, and the viewer's own changes still in force. */
const docsOf = (layers: Layers): Record<Audience, LayoutDoc> => ({
  everyone: layoutDocOf(valuesOf(layers.everyone)),
  me: layoutDocOf(valuesOf(liveMine(layers))),
});

/** The layout as clients see it: an explicit projection, like `crm/dto.ts`'s. */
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

/** What reading or changing a target needs: the target, its contributions, and its parser. */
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

/** A page's layout: its declared sections, both layers the caller reads, resolved. */
export const getLayout = async (
  workspace: WorkspaceContext,
  input: LayoutTarget,
  options: LayoutOptions = {},
): Promise<{ layout: Layout }> => {
  const { contributions, parseOptions, target } = await openTarget(workspace, input, options);
  const layers = await readLayers(db, workspace, layerTargetOf(target));
  return { layout: toLayout(target, contributions, layers, parseOptions) };
};

/**
 * `configure` ops with the attributes their options name (by id, slug or label) given by id, as
 * they are stored; BAD_REQUEST naming the op for a reference to no attribute it may name.
 */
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

/**
 * `layer`'s fields after `ops`, applied to its document over the layers below: BAD_REQUEST naming
 * an op that can't apply. As a change, so a path it leaves alone keeps what it holds.
 */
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

/**
 * Applies ops to the acted-for person's own layer (FORBIDDEN for nobody). Attribute references
 * in `configure` options are stored by id. An op that can't apply is BAD_REQUEST naming it.
 */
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

/** The paths of `me` that "Save for everyone" of `promoted` moves. */
const promotedPaths = (layers: Layers, promoted: true | readonly string[]) =>
  promoted === true ? undefined : promotablePaths(liveMine(layers), promoted);

/**
 * Saves a page's layout for everyone: the acted-for person's own changes (all, or those of the
 * sections named) become everyone's, then `ops` apply to everyone's layer.
 */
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
