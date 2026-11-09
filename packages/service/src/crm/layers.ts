/**
 * Layers as stored (`layer`): reading a target's two layers for the person a call acts for, and
 * writing them. A write locks the rows it changes and computes their fields from what they hold
 * then (`@repo/contract/layer/layers`), so two writes at once each keep the paths the other set.
 * No revisions: the last write to a path wins, and each write answers what it changed for the
 * activity log to undo.
 */
import type { ConfigActivityBody } from "@repo/contract/activity/activity-schema";
import type {
  Audience,
  LayerDelta,
  LayerFields,
  Layers,
  LayerTarget,
  LayerValues,
} from "@repo/contract/layer/layer-schema";
import { layerFieldsSchema } from "@repo/contract/layer/layer-schema";
import { layerDelta, undoPatch, withEveryone } from "@repo/contract/layer/layers";
import { and, eq, inArray, isNull, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, layer, view } from "@repo/db/drizzle-schema";
import { member, organization } from "@repo/db/drizzle-schema-auth";
import { z } from "zod";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { actingPersonId } from "../workspace/workspace-context";
import type { NewActivity } from "./activity-log";
import { logConfigActivity } from "./activity-log";
import type { DbExecutor } from "./db-executor";
import { badRequest, conflict, firstIssueText, notFound } from "./errors";

type LayerRow = typeof layer.$inferSelect;

/** Who reads a target's layers: everyone's, and the acted-for person's own (none for nobody). */
type Reader = Pick<WorkspaceContext, "organizationId" | "userId">;

/** The columns that say which target a row is of. */
const keyOf = (target: LayerTarget) => ({
  objectId: target.kind === "record" ? target.objectId : null,
  pluginId: target.kind === "plugin" ? target.pluginId : null,
  target: target.kind,
  viewId: target.kind === "view" ? target.viewId : null,
});

const isTarget = (organizationId: string, target: LayerTarget) => {
  const { objectId, pluginId, viewId } = keyOf(target);
  return and(
    eq(layer.organizationId, organizationId),
    eq(layer.target, target.kind),
    viewId === null ? isNull(layer.viewId) : eq(layer.viewId, viewId),
    objectId === null ? isNull(layer.objectId) : eq(layer.objectId, objectId),
    pluginId === null ? isNull(layer.pluginId) : eq(layer.pluginId, pluginId),
  );
};

const isReadBy = (userId: string | null) =>
  userId === null ? isNull(layer.userId) : or(isNull(layer.userId), eq(layer.userId, userId));

/** Stored fields that failed to parse, already logged (once per process). */
const unreadable = new Set<string>();

/** A row's fields, or none when they no longer parse (logged once). */
const fieldsOf = (row: LayerRow | undefined): LayerFields => {
  if (!row) {
    return {};
  }
  const parsed = layerFieldsSchema.safeParse(row.fields);
  if (parsed.success) {
    return parsed.data;
  }
  if (!unreadable.has(row.id)) {
    unreadable.add(row.id);
    console.warn(`[layers] unreadable layer ${row.id}`, z.prettifyError(parsed.error));
  }
  return {};
};

const layersOf = (rows: readonly LayerRow[]): Layers => ({
  everyone: fieldsOf(rows.find((row) => row.userId === null)),
  me: fieldsOf(rows.find((row) => row.userId !== null)),
});

/** A target's layers as `reader` reads them: everyone's, and their own. */
export const readLayers = async (
  executor: DbExecutor,
  reader: Reader,
  target: LayerTarget,
): Promise<Layers> =>
  layersOf(
    await executor
      .select()
      .from(layer)
      .where(and(isTarget(reader.organizationId, target), isReadBy(reader.userId))),
  );

/** Views' layers as `reader` reads them, by view id (every id has an entry). */
export const readViewLayers = async (
  executor: DbExecutor,
  reader: Reader,
  viewIds: readonly string[],
): Promise<Map<string, Layers>> => {
  const rows =
    viewIds.length === 0
      ? []
      : await executor
          .select()
          .from(layer)
          .where(
            and(
              eq(layer.organizationId, reader.organizationId),
              eq(layer.target, "view"),
              inArray(layer.viewId, [...viewIds]),
              isReadBy(reader.userId),
            ),
          );
  return new Map(
    viewIds.map((id) => [id, layersOf(rows.filter((row) => row.viewId === id))] as const),
  );
};

/** A workspace plugin's layers as a reader reads them, with when they were made and last changed. */
export interface PluginLayers {
  /** When its first layer the reader reads was made. */
  createdAt: Date;
  layers: Layers;
  /** When each of its layers the reader reads last changed. */
  updatedAt: Partial<Record<Audience, Date>>;
}

/**
 * Workspace plugins' layers as `reader` reads them (everyone's and their own), by plugin id: every
 * plugin's, or only `pluginId`'s.
 */
export const readPluginLayers = async (
  executor: DbExecutor,
  reader: Reader,
  pluginId?: string,
): Promise<Map<string, PluginLayers>> => {
  const rows = await executor
    .select()
    .from(layer)
    .where(
      and(
        eq(layer.organizationId, reader.organizationId),
        eq(layer.target, "plugin"),
        pluginId === undefined ? undefined : eq(layer.pluginId, pluginId),
        isReadBy(reader.userId),
      ),
    );
  const byPlugin = Map.groupBy(
    rows.flatMap((row) => (row.pluginId === null ? [] : [{ pluginId: row.pluginId, row }])),
    (entry) => entry.pluginId,
  );
  return new Map(
    [...byPlugin].map(([id, entries]) => {
      const own = entries.map((entry) => entry.row);
      const everyone = own.find((row) => row.userId === null);
      const mine = own.find((row) => row.userId !== null);
      const made = Math.min(...own.map((row) => row.createdAt.getTime()));
      return [
        id,
        {
          createdAt: new Date(made),
          layers: layersOf(own),
          updatedAt: { everyone: everyone?.updatedAt, me: mine?.updatedAt },
        },
      ];
    }),
  );
};

/** Deletes every layer of a workspace plugin, everyone's and each member's; whether there were any. */
export const deletePluginLayers = async (
  executor: DbExecutor,
  organizationId: string,
  pluginId: string,
) => {
  const deleted = await executor
    .delete(layer)
    .where(
      and(
        eq(layer.organizationId, organizationId),
        eq(layer.target, "plugin"),
        eq(layer.pluginId, pluginId),
      ),
    )
    .returning({ id: layer.id });
  return deleted.length > 0;
};

/** Stores everyone's layer of a target that has none yet: its values as `set` gives them. */
export const insertEveryoneLayer = async (
  executor: DbExecutor,
  organizationId: string,
  target: LayerTarget,
  values: LayerValues,
) => {
  await executor.insert(layer).values({
    ...keyOf(target),
    fields: withEveryone({}, { set: values }),
    organizationId,
    userId: null,
  });
};

/**
 * Locks the rows a target's layers hang off, before any layer: deleting the workspace, the view or
 * the object takes its row before its cascade reaches the layers, so it and a write holding a
 * layer wait for each other in one order. `FOR KEY SHARE`: only a delete conflicts. NOT_FOUND once
 * the view or object is gone. Returns the object the target is of (a view's, a record page's),
 * which its activity names.
 */
const lockParents = async (
  tx: DbExecutor,
  organizationId: string,
  target: LayerTarget,
): Promise<string | null> => {
  await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .for("key share");
  if (target.kind === "view") {
    const [row] = await tx
      .select({ objectId: view.objectId })
      .from(view)
      .where(and(eq(view.organizationId, organizationId), eq(view.id, target.viewId)))
      .for("key share");
    if (!row) {
      throw notFound("No such view in this workspace.");
    }
    return row.objectId;
  }
  if (target.kind === "record") {
    const [row] = await tx
      .select({ id: crmObject.id })
      .from(crmObject)
      .where(and(eq(crmObject.organizationId, organizationId), eq(crmObject.id, target.objectId)))
      .for("key share");
    if (!row) {
      throw notFound("No such object in this workspace.");
    }
    return row.id;
  }
  return null;
};

/** The row of one layer, made empty when there is none yet, locked inside `tx`. */
const lockLayer = async (
  tx: DbExecutor,
  organizationId: string,
  target: LayerTarget,
  userId: string | null,
): Promise<LayerFields> => {
  await tx
    .insert(layer)
    .values({ ...keyOf(target), fields: {}, organizationId, userId })
    .onConflictDoNothing();
  const [row] = await tx
    .select()
    .from(layer)
    .where(
      and(
        isTarget(organizationId, target),
        userId === null ? isNull(layer.userId) : eq(layer.userId, userId),
      ),
    )
    .for("update");
  return fieldsOf(row);
};

const storeLayer = async (
  tx: DbExecutor,
  organizationId: string,
  target: LayerTarget,
  userId: string | null,
  fields: LayerFields,
) => {
  await tx
    .update(layer)
    .set({ fields })
    .where(
      and(
        isTarget(organizationId, target),
        userId === null ? isNull(layer.userId) : eq(layer.userId, userId),
      ),
    );
};

/** What a write did: both layers after it, each changed layer's delta, and their entries. */
export interface LayersWritten {
  /** The `layer_updated` entries logged, one per layer changed: what `activity.undo` takes. */
  activityIds: string[];
  after: Layers;
  deltas: Partial<Record<Audience, LayerDelta>>;
}

/**
 * Writes a target's layers inside `tx`: locks what they hang off, then the ones `writes` names
 * (everyone's first, then the acted-for person's), and stores what `edit` makes of both. `edit`
 * may throw a BAD_REQUEST to refuse; a layer that would no longer parse (past `MAX_LAYER_PATHS`)
 * is refused too, as it would read as empty; a layer `edit` leaves as it was isn't written. Each
 * layer changed is logged in `tx` as a `layer_updated` entry with its delta (a Just-me one shown
 * only to its owner), every click included; `revertsId` names the entry the write undoes.
 */
export const writeLayersIn = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  target: LayerTarget,
  writes: readonly Audience[],
  edit: (layers: Layers) => Layers,
  revertsId?: string,
): Promise<LayersWritten> => {
  const { organizationId } = workspace;
  const userId = writes.includes("me") ? actingPersonId(workspace) : workspace.userId;
  const objectId = await lockParents(tx, organizationId, target);
  const locked: Partial<Layers> = {};
  if (writes.includes("everyone")) {
    locked.everyone = await lockLayer(tx, organizationId, target, null);
  }
  if (userId !== null && writes.includes("me")) {
    locked.me = await lockLayer(tx, organizationId, target, userId);
  }
  const read = await readLayers(tx, { organizationId, userId }, target);
  const before: Layers = { everyone: locked.everyone ?? read.everyone, me: locked.me ?? read.me };
  const edited = edit(before);
  const after: Layers = {
    everyone: writes.includes("everyone") ? edited.everyone : before.everyone,
    me: writes.includes("me") ? edited.me : before.me,
  };
  const deltas: LayersWritten["deltas"] = {};
  const entries: NewActivity<ConfigActivityBody>[] = [];
  for (const audience of writes) {
    const parsed = layerFieldsSchema.safeParse(after[audience]);
    if (!parsed.success) {
      throw badRequest(`This change can't be kept: ${firstIssueText(parsed.error)}`);
    }
    const delta = layerDelta(before[audience], after[audience]);
    if (Object.keys(delta.before).length > 0 || Object.keys(delta.after).length > 0) {
      deltas[audience] = delta;
      entries.push({
        body: { ...delta, audience, kind: "layer_updated", target },
        objectId,
        recordId: null,
        revertsId,
      });
      await storeLayer(
        tx,
        organizationId,
        target,
        audience === "everyone" ? null : userId,
        after[audience],
      );
    }
  }
  return { activityIds: await logConfigActivity(tx, workspace, entries), after, deltas };
};

/** `writeLayersIn`, in a transaction of its own. */
export const writeLayers = (
  workspace: WorkspaceContext,
  target: LayerTarget,
  writes: readonly Audience[],
  edit: (layers: Layers) => Layers,
) => db.transaction((tx) => writeLayersIn(tx, workspace, target, writes, edit));

export type LayerChangeEntry = Extract<ConfigActivityBody, { kind: "layer_updated" }>;

/**
 * Undoes a `layer_updated` entry inside `tx`: each path it changed goes back to its entry before,
 * unless the path changed again since (`undoPatch`). A Just-me entry is undone in the acted-for
 * person's own layer (whose owner the caller checked them to be). CONFLICT when every path
 * changed since: there is nothing left to undo. Logs the undo as an entry reverting `entryId`.
 */
export const undoLayerChange = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  entryId: string,
  { after, audience, before, target }: LayerChangeEntry,
) => {
  const written = await writeLayersIn(
    tx,
    workspace,
    target,
    [audience],
    (layers) => ({ ...layers, [audience]: undoPatch({ after, before }, layers[audience]).fields }),
    entryId,
  );
  if (written.activityIds.length === 0) {
    throw conflict("It changed again since, so there is nothing left to undo.");
  }
  return written;
};

/** A view's layers, everyone's and every person's, as a delete keeps them for its undo. */
export const viewLayersOf = async (tx: DbExecutor, organizationId: string, viewId: string) => {
  const rows = await tx
    .select({ fields: layer.fields, userId: layer.userId })
    .from(layer)
    .where(
      and(
        eq(layer.organizationId, organizationId),
        eq(layer.target, "view"),
        eq(layer.viewId, viewId),
      ),
    );
  return rows.flatMap((row) => {
    const fields = layerFieldsSchema.safeParse(row.fields);
    return fields.success ? [{ fields: fields.data, userId: row.userId }] : [];
  });
};

/**
 * Stores a deleted view's layers again (`viewLayersOf`), inside `tx`, once its row is back. A
 * person who left the workspace since has no layer to come back to.
 */
export const restoreViewLayers = async (
  tx: DbExecutor,
  organizationId: string,
  viewId: string,
  layers: readonly { fields: LayerFields; userId: string | null }[],
) => {
  const people = layers.flatMap(({ userId }) => (userId === null ? [] : [userId]));
  const members =
    people.length === 0
      ? []
      : await tx
          .select({ userId: member.userId })
          .from(member)
          .where(and(eq(member.organizationId, organizationId), inArray(member.userId, people)));
  const present = new Set(members.map((row) => row.userId));
  const kept = layers.filter(({ userId }) => userId === null || present.has(userId));
  if (kept.length > 0) {
    await tx.insert(layer).values(
      kept.map(({ fields, userId }) => ({
        ...keyOf({ kind: "view", viewId }),
        fields,
        organizationId,
        userId,
      })),
    );
  }
};
