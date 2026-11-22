import type { ConfigActivityBody } from "@repo/contract/activity/activity-schema";
import type {
  Audience,
  LayerDelta,
  LayerEntries,
  Layers,
  LayerTarget,
  LayerValues,
} from "@repo/contract/layer/layer-schema";
import { layerEntriesSchema } from "@repo/contract/layer/layer-schema";
import { layerDelta, undoPatch, withEveryone } from "@repo/contract/layer/layers";
import { and, eq, inArray, isNull, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { crmObject, layer, view } from "@repo/db/drizzle-schema";
import { member, organization } from "@repo/db/drizzle-schema-auth";

import type { ActingContext, WorkspaceContext } from "../workspace/workspace-context";
import type { NewActivity } from "../activity/activity-log";
import { insertActivity } from "../activity/activity-log";
import type { DbExecutor } from "../crm/db-executor";
import { changedAgainSince } from "../crm/config-changes";
import { badRequest, firstIssueText, notFound, warnUnreadableOnce } from "../crm/errors";

type LayerRow = typeof layer.$inferSelect;

/** Reading as nobody (plugin code, Everyone's version) reads only Everyone's layer. */
type Reader = Pick<ActingContext, "organizationId" | "userId">;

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

const entriesOf = (row: LayerRow | undefined) => {
  if (!row) {
    return {};
  }

  const parsed = layerEntriesSchema.safeParse(row.entries);

  if (parsed.success) {
    return parsed.data;
  }

  warnUnreadableOnce("layers", `layer ${row.id}`, parsed.error);

  return {};
};

const layersOf = (rows: readonly LayerRow[]) => ({
  everyone: entriesOf(rows.find((row) => row.userId === null)),
  me: entriesOf(rows.find((row) => row.userId !== null)),
});

export const readLayers = async (executor: DbExecutor, reader: Reader, target: LayerTarget) =>
  layersOf(
    await executor
      .select()
      .from(layer)
      .where(and(isTarget(reader.organizationId, target), isReadBy(reader.userId))),
  );

export const readViewLayers = async (
  executor: DbExecutor,
  reader: Reader,
  viewIds: readonly string[],
) => {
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
  ) satisfies Map<string, Layers>;
};

export interface PluginLayers {
  createdAt: Date;
  layers: Layers;
  updatedAt: Partial<Record<Audience, Date>>;
}

export const readPluginLayers = async (executor: DbExecutor, reader: Reader, pluginId?: string) => {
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
  ) satisfies Map<string, PluginLayers>;
};

/** Every member's layers of the plugin, or one person's own alone. */
export const deletePluginLayers = async (
  executor: DbExecutor,
  organizationId: string,
  pluginId: string,
  whose: "all" | { userId: string },
) => {
  const deleted = await executor
    .delete(layer)
    .where(
      and(
        eq(layer.organizationId, organizationId),
        eq(layer.target, "plugin"),
        eq(layer.pluginId, pluginId),
        whose === "all" ? undefined : eq(layer.userId, whose.userId),
      ),
    )
    .returning({ id: layer.id });

  return deleted.length > 0;
};

export const insertEveryoneLayer = async (
  executor: DbExecutor,
  organizationId: string,
  target: LayerTarget,
  values: LayerValues,
) => {
  await executor.insert(layer).values({
    ...keyOf(target),
    entries: withEveryone({}, { set: values }),
    organizationId,
    userId: null,
  });
};

export const lockWorkspaceRow = (tx: DbExecutor, organizationId: string) =>
  tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .for("key share");

const lockParents = async (tx: DbExecutor, organizationId: string, target: LayerTarget) => {
  await lockWorkspaceRow(tx, organizationId);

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

const lockLayer = async (
  tx: DbExecutor,
  organizationId: string,
  target: LayerTarget,
  userId: string | null,
) => {
  await tx
    .insert(layer)
    .values({ ...keyOf(target), entries: {}, organizationId, userId })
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

  return entriesOf(row);
};

const storeLayer = async (
  tx: DbExecutor,
  organizationId: string,
  target: LayerTarget,
  userId: string | null,
  entries: LayerEntries,
) => {
  await tx
    .update(layer)
    .set({ entries })
    .where(
      and(
        isTarget(organizationId, target),
        userId === null ? isNull(layer.userId) : eq(layer.userId, userId),
      ),
    );
};

interface LayersWritten {
  activityIds: string[];
  after: Layers;
  deltas: Partial<Record<Audience, LayerDelta>>;
}

export const writeLayersIn = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  target: LayerTarget,
  writes: readonly Audience[],
  edit: (layers: Layers) => Layers,
  revertsId?: string,
) => {
  const { organizationId, userId } = workspace;
  const objectId = await lockParents(tx, organizationId, target);
  const locked: Partial<Layers> = {};

  if (writes.includes("everyone")) {
    locked.everyone = await lockLayer(tx, organizationId, target, null);
  }

  if (writes.includes("me")) {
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
    const parsed = layerEntriesSchema.safeParse(after[audience]);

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

  return { activityIds: await insertActivity(tx, workspace, entries), after, deltas };
};

export const writeLayers = (
  workspace: WorkspaceContext,
  target: LayerTarget,
  writes: readonly Audience[],
  edit: (layers: Layers) => Layers,
) => db.transaction((tx) => writeLayersIn(tx, workspace, target, writes, edit));

export type LayerChangeEntry = Extract<ConfigActivityBody, { kind: "layer_updated" }>;

/** CONFLICT when every path changed since: there is nothing left to undo. */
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
    (layers) => ({ ...layers, [audience]: undoPatch({ after, before }, layers[audience]) }),
    entryId,
  );

  if (written.activityIds.length === 0) {
    throw changedAgainSince("It");
  }

  return written;
};

export const viewLayersOf = async (tx: DbExecutor, organizationId: string, viewId: string) => {
  const rows = await tx
    .select({ entries: layer.entries, id: layer.id, userId: layer.userId })
    .from(layer)
    .where(
      and(
        eq(layer.organizationId, organizationId),
        eq(layer.target, "view"),
        eq(layer.viewId, viewId),
      ),
    );

  return rows.flatMap((row) => {
    const entries = layerEntriesSchema.safeParse(row.entries);

    if (entries.success) {
      return [{ entries: entries.data, userId: row.userId }];
    }

    warnUnreadableOnce("layers", `layer ${row.id}`, entries.error);

    return [];
  });
};

/** A person who left the workspace since has no layer to come back to. */
export const restoreViewLayers = async (
  tx: DbExecutor,
  organizationId: string,
  viewId: string,
  layers: readonly { entries: LayerEntries; userId: string | null }[],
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
      kept.map(({ entries, userId }) => ({
        ...keyOf({ kind: "view", viewId }),
        entries,
        organizationId,
        userId,
      })),
    );
  }
};
