/**
 * Page layouts: reading one (the surface's declared panels, their states here, and its two
 * layers resolved by the contract's `resolveLayout`), changing a layer with ops, its history and
 * restoring an earlier version. Every save is a new revision of its layer, written only over the
 * revision the caller read; the last `LAYOUT_HISTORY_KEPT` are kept.
 */
import { isDeepStrictEqual } from "node:util";

import type { AttributeRefField, RefResolution } from "@repo/contract/crm/attribute-ref";
import { resolveAttributeRefs, sanitizeAttributeRefs } from "@repo/contract/crm/attribute-ref";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import { jsonObjectSchema } from "@repo/contract/crm/value-schema";
import { LAYOUT_CHANGED_REASON } from "@repo/contract/error-data";
import { applyLayoutOps } from "@repo/contract/layout/apply-layout-ops";
import type {
  Audience,
  ContributionState,
  Layout,
  LayoutChange,
  LayoutContributionInfo,
  LayoutDoc,
  LayoutHistoryInput,
  LayoutOp,
  LayoutRevision,
  LayoutTarget,
  RestoreLayoutInput,
  UpdateLayoutInput,
} from "@repo/contract/layout/layout-schema";
import {
  EMPTY_LAYOUT_DOC,
  isCustomized,
  LAYOUT_HISTORY_KEPT,
  layoutChangeSchema,
  layoutDocSchema,
} from "@repo/contract/layout/layout-schema";
import type { OptionsParser } from "@repo/contract/layout/resolve-layout";
import { resolveLayout } from "@repo/contract/layout/resolve-layout";
import type { LayoutSurface } from "@repo/contract/plugin/slots";
import { slotsOf } from "@repo/contract/plugin/slots";
import type { WhenFacts } from "@repo/contract/plugin/when";
import { whenFactsOf, whenHolds } from "@repo/contract/plugin/when";
import { and, desc, eq, isNull, lte, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { layout, layoutRevision } from "@repo/db/drizzle-schema";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { enabledPluginIds } from "../plugins/installation-store";
import type { PluginRegistry, RegisteredPanel } from "../plugins/registry";
import { registeredFieldType, registryOf } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";
import type { DbExecutor } from "./db-executor";
import type { AttributeRow, ObjectRow } from "./dto";
import { badRequest, notFound } from "./errors";
import { loadAttributeRows, requireObjectRow } from "./metadata";

type LayoutRow = typeof layout.$inferSelect;
type LayoutRevisionRow = typeof layoutRevision.$inferSelect;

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

/** The CONFLICT of a write over a revision that is no longer the layer's. */
const layoutChanged = () =>
  new ORPCError("CONFLICT", {
    data: { reason: LAYOUT_CHANGED_REASON },
    message:
      "This layout changed since it was read: read it again with layouts_get and apply the change to it.",
  });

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

/** The panels declared for the surface's slots, with whether each can show here. */
const contributionsOf = async (
  workspace: WorkspaceContext,
  target: Target,
  registry: PluginRegistry,
): Promise<LayoutContributionInfo[]> => {
  const slots: ReadonlySet<string> = new Set(slotsOf(target.surface));
  const panels = [...registry.panels.values()].filter((panel) => slots.has(panel.declaration.slot));
  if (panels.length === 0) {
    return [];
  }
  const enabled = await enabledPluginIds(workspace.organizationId, registry);
  const facts = whenFactsOf(target.attributes);
  return panels.map((panel): LayoutContributionInfo => {
    const { declaration } = panel;
    const state = stateOf(panel, enabled, facts);
    return {
      default: {
        order: declaration.default?.order ?? 100,
        placed: declaration.default !== undefined,
        slot: declaration.slot,
      },
      description: declaration.description ?? null,
      icon: declaration.icon,
      id: panel.id,
      optionsSchema: panel.optionsSchema,
      plugin: { id: panel.pluginId, name: panel.pluginName, tier: panel.tier },
      rank: panel.rank,
      state,
      title: declaration.title,
    };
  });
};

/** The rows of a target's layers the caller may read: everyone's, and their own. */
const layerRows = (executor: DbExecutor, workspace: WorkspaceContext, target: Target) =>
  executor
    .select()
    .from(layout)
    .where(
      and(
        eq(layout.organizationId, workspace.organizationId),
        eq(layout.surface, target.surface),
        target.object === null ? isNull(layout.objectId) : eq(layout.objectId, target.object.id),
        workspace.userId === null
          ? isNull(layout.userId)
          : or(isNull(layout.userId), eq(layout.userId, workspace.userId)),
      ),
    );

/** Stored documents that failed to parse, already logged (once per process). */
const unreadable = new Set<string>();

/** A layer's document as stored, or empty when it no longer parses (logged once). */
const docOf = (row: LayoutRow | undefined): LayoutDoc => {
  if (!row) {
    return EMPTY_LAYOUT_DOC;
  }
  const parsed = layoutDocSchema.safeParse(row.doc);
  if (parsed.success) {
    return parsed.data;
  }
  if (!unreadable.has(row.id)) {
    unreadable.add(row.id);
    console.warn(`[layouts] unreadable layout ${row.id}`, z.prettifyError(parsed.error));
  }
  return EMPTY_LAYOUT_DOC;
};

interface StoredLayers {
  docs: Record<Audience, LayoutDoc>;
  rows: Record<Audience, LayoutRow | undefined>;
}

const storedLayers = (rows: readonly LayoutRow[]): StoredLayers => {
  const everyone = rows.find((row) => row.userId === null);
  const me = rows.find((row) => row.userId !== null);
  return { docs: { everyone: docOf(everyone), me: docOf(me) }, rows: { everyone, me } };
};

/** The layout as clients see it: an explicit projection, like `crm/dto.ts`'s. */
const toLayout = (
  target: Target,
  contributions: LayoutContributionInfo[],
  { docs, rows }: StoredLayers,
  parseOptions: OptionsParser,
): Layout => {
  const resolved = resolveLayout({
    contributions,
    layers: docs,
    parseOptions,
    surface: target.surface,
  });
  const layer = (audience: Audience) => ({
    customized: isCustomized(docs[audience]),
    doc: docs[audience],
    revision: rows[audience]?.revision ?? 0,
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

const toLayoutRevision = (row: LayoutRevisionRow): LayoutRevision | null => {
  const change = layoutChangeSchema.safeParse(row.change);
  if (!change.success) {
    return null;
  }
  return {
    actor: { name: row.actor.name, type: row.actor.type },
    change: change.data,
    createdAt: row.createdAt.toISOString(),
    revision: row.revision,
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

/** A page's layout: its declared sections, both layers the caller reads, resolved. */
export const getLayout = async (
  workspace: WorkspaceContext,
  input: LayoutTarget,
  options: LayoutOptions = {},
): Promise<{ layout: Layout }> => {
  const { contributions, parseOptions, target } = await openTarget(workspace, input, options);
  const rows = await layerRows(db, workspace, target);
  return { layout: toLayout(target, contributions, storedLayers(rows), parseOptions) };
};

/** The person a layer is for: null for everyone's; the acted-for person's own (FORBIDDEN for none). */
const layerUserId = (workspace: WorkspaceContext, audience: Audience) =>
  audience === "everyone" ? null : actingPersonId(workspace);

/** The words of field types, for refusals ("a Select field"). */
const typeLabels = (types: readonly string[], registry: PluginRegistry) =>
  types.map((type) => registeredFieldType(type, registry)?.label ?? type).join(" or ");

/** Why a `configure` op's attribute reference names nothing it may. */
const refRefusal = (
  failure: Extract<RefResolution<AttributeRow>, { ok: false }>,
  field: AttributeRefField,
  object: ObjectRow | null,
  registry: PluginRegistry,
) => {
  const kind = field.types.length === 0 ? "" : `${typeLabels(field.types, registry)} `;
  const fields = failure.eligible.map((attribute) => attribute.slug).join(", ");
  const name = object?.labelPlural ?? "This page";
  if (failure.eligible.length === 0) {
    return `${failure.key}: ${name} has no ${kind}field to use here: add one first.`;
  }
  if (failure.found) {
    return `${failure.key}: ${failure.found.label} is a ${typeLabels([failure.found.type], registry)} field; it takes a ${kind}field: ${fields}.`;
  }
  return `${failure.key}: ${name} has no field "${failure.name}". It takes one of: ${fields}.`;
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
      const field = panel.attributeRefs.get(resolved.key) ?? { many: false, types: [] };
      throw badRequest(
        `ops[${index}] (configure): ${refRefusal(resolved, field, target.object, registry)}`,
      );
    }
    return { ...op, options: resolved.options };
  });

interface LayerWrite {
  audience: Audience;
  change: LayoutChange;
  /** The new document, from the layers as stored (it throws a BAD_REQUEST to refuse). */
  docAfter: (stored: StoredLayers) => LayoutDoc;
  revision: number;
}

/**
 * Writes a layer in one transaction: over the revision the caller read (else CONFLICT), nothing
 * when the document doesn't change, else the next revision with its history row, pruning the
 * versions past the last `LAYOUT_HISTORY_KEPT`.
 */
const writeLayer = async (
  workspace: WorkspaceContext,
  target: Target,
  { audience, change, docAfter, revision }: LayerWrite,
) => {
  const userId = layerUserId(workspace, audience);
  await db.transaction(async (tx) => {
    const stored = storedLayers(await layerRows(tx, workspace, target));
    const row = stored.rows[audience];
    if ((row?.revision ?? 0) !== revision) {
      throw layoutChanged();
    }
    const doc = docAfter(stored);
    if (isDeepStrictEqual(doc, stored.docs[audience])) {
      return;
    }
    const nextRevision = revision + 1;
    const [written] = row
      ? await tx
          .update(layout)
          .set({ doc, revision: nextRevision })
          .where(and(eq(layout.id, row.id), eq(layout.revision, revision)))
          .returning({ id: layout.id })
      : await tx
          .insert(layout)
          .values({
            doc,
            objectId: target.object?.id ?? null,
            organizationId: workspace.organizationId,
            revision: nextRevision,
            surface: target.surface,
            userId,
          })
          .onConflictDoNothing()
          .returning({ id: layout.id });
    if (!written) {
      throw layoutChanged();
    }
    await tx.insert(layoutRevision).values({
      actor: workspace.actor,
      change,
      doc,
      layoutId: written.id,
      organizationId: workspace.organizationId,
      revision: nextRevision,
    });
    await tx
      .delete(layoutRevision)
      .where(
        and(
          eq(layoutRevision.layoutId, written.id),
          lte(layoutRevision.revision, nextRevision - LAYOUT_HISTORY_KEPT),
        ),
      );
  });
};

/**
 * Applies ops to one layer (`everyone`, or the acted-for person's `me`) over the revision the
 * caller read. Attribute references in `configure` options are stored by id. An op that can't
 * apply is BAD_REQUEST naming it; a result equal to the stored document writes nothing.
 */
export const updateLayout = async (
  workspace: WorkspaceContext,
  input: UpdateLayoutInput,
  options: LayoutOptions = {},
): Promise<{ layout: Layout }> => {
  layerUserId(workspace, input.audience);
  const { contributions, parseOptions, registry, target } = await openTarget(
    workspace,
    input,
    options,
  );
  const ops = withAttributeIds(input.ops, target, registry);
  await writeLayer(workspace, target, {
    audience: input.audience,
    change: { kind: "update", ops },
    docAfter: ({ docs }) => {
      const applied = applyLayoutOps({
        audience: input.audience,
        contributions,
        layers: docs,
        ops,
        parseOptions,
        surface: target.surface,
      });
      if (!applied.ok) {
        throw badRequest(applied.message);
      }
      return applied.doc;
    },
    revision: input.revision,
  });
  return await getLayout(workspace, input, options);
};

/** The layer's row (null when it was never saved), for its history. */
const layerRow = async (workspace: WorkspaceContext, target: Target, audience: Audience) =>
  storedLayers(await layerRows(db, workspace, target)).rows[audience] ?? null;

/** A layer's saved versions, newest first. */
export const listLayoutHistory = async (
  workspace: WorkspaceContext,
  input: LayoutHistoryInput,
): Promise<{ revisions: LayoutRevision[] }> => {
  layerUserId(workspace, input.audience);
  const target = await targetOf(workspace, input);
  const row = await layerRow(workspace, target, input.audience);
  if (!row) {
    return { revisions: [] };
  }
  const rows = await db
    .select()
    .from(layoutRevision)
    .where(
      and(
        eq(layoutRevision.organizationId, workspace.organizationId),
        eq(layoutRevision.layoutId, row.id),
      ),
    )
    .orderBy(desc(layoutRevision.revision))
    .limit(LAYOUT_HISTORY_KEPT);
  return { revisions: rows.flatMap((revision) => toLayoutRevision(revision) ?? []) };
};

/**
 * Makes version `to` of a layer current again, as a new revision over the one the caller read.
 * A version past the kept history is NOT_FOUND.
 */
export const restoreLayout = async (
  workspace: WorkspaceContext,
  input: RestoreLayoutInput,
  options: LayoutOptions = {},
): Promise<{ layout: Layout }> => {
  layerUserId(workspace, input.audience);
  const target = await targetOf(workspace, input);
  const row = await layerRow(workspace, target, input.audience);
  const [version] = row
    ? await db
        .select({ doc: layoutRevision.doc })
        .from(layoutRevision)
        .where(and(eq(layoutRevision.layoutId, row.id), eq(layoutRevision.revision, input.to)))
    : [];
  if (!version) {
    throw notFound(
      `Version ${input.to} of this layout isn't kept (the last ${LAYOUT_HISTORY_KEPT} are).`,
    );
  }
  const doc: JsonObject | LayoutDoc = version.doc;
  const restored = layoutDocSchema.safeParse(doc);
  await writeLayer(workspace, target, {
    audience: input.audience,
    change: { from: input.to, kind: "restore" },
    docAfter: () => (restored.success ? restored.data : EMPTY_LAYOUT_DOC),
    revision: input.revision,
  });
  return await getLayout(workspace, input, options);
};
