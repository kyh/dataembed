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
import { layerDelta, promote, undoPatch, withEveryone } from "@repo/contract/layer/layers";
import { runInOrder } from "@repo/contract/run-in-order";
import { and, eq, inArray, isNotNull, isNull, notExists, or } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { layers, objects, views } from "@repo/db/drizzle-schema";
import { workspaces } from "@repo/db/drizzle-schema-auth";

import type { NewActivity } from "../activity/activity-log.ts";
import { insertActivity } from "../activity/activity-log.ts";
import { badRequest, firstIssueText, notFound, warnUnreadableOnce } from "../errors.ts";
import { membersAmong } from "../workspace/membership.ts";
import type {
  ConfigWriter,
  ReadingContext,
  WorkspaceContext,
} from "../workspace/workspace-context.ts";
import { changedAgainSince } from "./config-changes.ts";

type LayerRow = typeof layers.$inferSelect;

/** Reading as nobody (plugin code, Everyone's version) reads only Everyone's layer. */
type Reader = Pick<ReadingContext, "workspaceId" | "userId">;

const keyOf = (target: LayerTarget) => ({
  objectId: target.kind === "record" ? target.objectId : null,
  pluginId: target.kind === "plugin" ? target.pluginId : null,
  targetKind: target.kind,
  viewId: target.kind === "view" ? target.viewId : null,
});

const isTarget = (workspaceId: string, target: LayerTarget) => {
  const { objectId, pluginId, viewId } = keyOf(target);

  return and(
    eq(layers.workspaceId, workspaceId),
    eq(layers.targetKind, target.kind),
    viewId === null ? isNull(layers.viewId) : eq(layers.viewId, viewId),
    objectId === null ? isNull(layers.objectId) : eq(layers.objectId, objectId),
    pluginId === null ? isNull(layers.pluginId) : eq(layers.pluginId, pluginId),
  );
};

const isReadBy = (userId: string | null) =>
  userId === null ? isNull(layers.userId) : or(isNull(layers.userId), eq(layers.userId, userId));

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
      .from(layers)
      .where(and(isTarget(reader.workspaceId, target), isReadBy(reader.userId))),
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
          .from(layers)
          .where(
            and(
              eq(layers.workspaceId, reader.workspaceId),
              eq(layers.targetKind, "view"),
              inArray(layers.viewId, [...viewIds]),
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
    .from(layers)
    .where(
      and(
        eq(layers.workspaceId, reader.workspaceId),
        eq(layers.targetKind, "plugin"),
        pluginId === undefined ? undefined : eq(layers.pluginId, pluginId),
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

/**
 * Every member's layers of the plugin, or one person's own, with Everyone's versionless row once
 * no member's is left: a row left behind would keep undo of its old changes open, while another
 * member's own plugin of that id may need it for theirs.
 */
export const deletePluginLayers = async (
  executor: DbExecutor,
  workspaceId: string,
  pluginId: string,
  whose: "all" | { userId: string },
) => {
  const ofPlugin = and(
    eq(layers.workspaceId, workspaceId),
    eq(layers.targetKind, "plugin"),
    eq(layers.pluginId, pluginId),
  );

  if (whose === "all") {
    await executor.delete(layers).where(ofPlugin);

    return;
  }

  await executor.delete(layers).where(and(ofPlugin, eq(layers.userId, whose.userId)));

  await executor.delete(layers).where(
    and(
      ofPlugin,
      isNull(layers.userId),
      notExists(
        executor
          .select({ id: layers.id })
          .from(layers)
          .where(and(ofPlugin, isNotNull(layers.userId))),
      ),
    ),
  );
};

/** A target's first Everyone layer: one already there stays as it is. */
export const insertEveryoneLayer = async (
  executor: DbExecutor,
  workspaceId: string,
  target: LayerTarget,
  values: LayerValues,
) => {
  await executor
    .insert(layers)
    .values({
      ...keyOf(target),
      entries: withEveryone({}, { set: values }),
      userId: null,
      workspaceId,
    })
    .onConflictDoNothing();
};

export const lockWorkspaceRow = (tx: DbExecutor, workspaceId: string) =>
  tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .for("key share");

const lockParents = async (tx: DbExecutor, workspaceId: string, target: LayerTarget) => {
  await lockWorkspaceRow(tx, workspaceId);

  if (target.kind === "view") {
    const [row] = await tx
      .select({ objectId: views.objectId })
      .from(views)
      .where(and(eq(views.workspaceId, workspaceId), eq(views.id, target.viewId)))
      .for("key share");

    if (!row) {
      throw notFound("No such view in this workspace.");
    }

    return row.objectId;
  }

  if (target.kind === "record") {
    const [row] = await tx
      .select({ id: objects.id })
      .from(objects)
      .where(and(eq(objects.workspaceId, workspaceId), eq(objects.id, target.objectId)))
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
  workspaceId: string,
  target: LayerTarget,
  userId: string | null,
) => {
  await tx
    .insert(layers)
    .values({ ...keyOf(target), entries: {}, userId, workspaceId })
    .onConflictDoNothing();

  const [row] = await tx
    .select()
    .from(layers)
    .where(
      and(
        isTarget(workspaceId, target),
        userId === null ? isNull(layers.userId) : eq(layers.userId, userId),
      ),
    )
    .for("update");

  return entriesOf(row);
};

const storeLayer = async (
  tx: DbExecutor,
  workspaceId: string,
  target: LayerTarget,
  userId: string | null,
  entries: LayerEntries,
) => {
  await tx
    .update(layers)
    .set({ entries })
    .where(
      and(
        isTarget(workspaceId, target),
        userId === null ? isNull(layers.userId) : eq(layers.userId, userId),
      ),
    );
};

interface LayersWritten {
  activityIds: string[];
  after: Layers;
  deltas: Partial<Record<Audience, LayerDelta>>;
}

/** A target's layers, each of `audiences` locked until the transaction ends. */
export const lockLayers = async (
  tx: DbExecutor,
  { userId, workspaceId }: Pick<ReadingContext, "workspaceId" | "userId">,
  target: LayerTarget,
  audiences: readonly Audience[],
) => {
  const objectId = await lockParents(tx, workspaceId, target);
  const locked: Partial<Layers> = {};

  if (audiences.includes("everyone")) {
    locked.everyone = await lockLayer(tx, workspaceId, target, null);
  }

  if (audiences.includes("me")) {
    locked.me = await lockLayer(tx, workspaceId, target, userId);
  }

  if (locked.everyone && locked.me) {
    return { layers: { everyone: locked.everyone, me: locked.me }, objectId };
  }

  const read = await readLayers(tx, { userId, workspaceId }, target);

  return {
    layers: {
      everyone: locked.everyone ?? read.everyone,
      me: locked.me ?? read.me,
    } satisfies Layers,
    objectId,
  };
};

const writeLayersIn = async (
  tx: DbExecutor,
  workspace: ConfigWriter,
  target: LayerTarget,
  writes: readonly Audience[],
  edit: (layers: Layers) => Layers,
  revertsActivityId?: string,
) => {
  const { workspaceId, userId } = workspace;
  const { layers: before, objectId } = await lockLayers(tx, workspace, target, writes);

  if (workspace.actor === null && Object.keys(before.everyone).length > 0) {
    return { activityIds: [], after: before, deltas: {} } satisfies LayersWritten;
  }

  const edited = edit(before);

  const after: Layers = {
    everyone: writes.includes("everyone") ? edited.everyone : before.everyone,
    me: writes.includes("me") ? edited.me : before.me,
  };

  const deltas: LayersWritten["deltas"] = {};
  const entries: NewActivity<ConfigActivityBody>[] = [];

  await runInOrder(writes, async (audience) => {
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
        revertsActivityId,
      });
      await storeLayer(
        tx,
        workspaceId,
        target,
        audience === "everyone" ? null : userId,
        after[audience],
      );
    }
  });

  return { activityIds: await insertActivity(tx, workspace, entries), after, deltas };
};

export const writeLayers = async (
  workspace: ConfigWriter,
  target: LayerTarget,
  writes: readonly Audience[],
  edit: (layers: Layers) => Layers,
  executor: DbExecutor = db,
) =>
  await executor.transaction(
    async (tx) => await writeLayersIn(tx, workspace, target, writes, edit),
  );

/** Resolve personal paths under the lock, before editing the shared layer and recording both deltas. */
export const saveForEveryoneIn = async (
  tx: DbExecutor,
  workspace: ConfigWriter,
  target: LayerTarget,
  options: {
    promote?: true | readonly string[];
    paths: (layers: Layers, selected: readonly string[]) => readonly string[];
    edit?: (layers: Layers) => Layers;
  },
) => {
  const selected = options.promote;
  const writes: Audience[] = selected === undefined ? ["everyone"] : ["everyone", "me"];

  return await writeLayersIn(tx, workspace, target, writes, (current) => {
    const shared =
      selected === undefined
        ? current
        : promote(current, selected === true ? undefined : options.paths(current, selected));

    return options.edit?.(shared) ?? shared;
  });
};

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
    (current) => ({ ...current, [audience]: undoPatch({ after, before }, current[audience]) }),
    entryId,
  );

  if (written.activityIds.length === 0) {
    throw changedAgainSince("It");
  }

  return written;
};

export const viewLayersOf = async (tx: DbExecutor, workspaceId: string, viewId: string) => {
  const rows = await tx
    .select({ entries: layers.entries, id: layers.id, userId: layers.userId })
    .from(layers)
    .where(
      and(
        eq(layers.workspaceId, workspaceId),
        eq(layers.targetKind, "view"),
        eq(layers.viewId, viewId),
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
  workspaceId: string,
  viewId: string,
  copied: readonly { entries: LayerEntries; userId: string | null }[],
) => {
  const present = await membersAmong(
    tx,
    workspaceId,
    copied.map(({ userId }) => userId),
  );

  const kept = copied.filter(({ userId }) => userId === null || present.has(userId));

  if (kept.length > 0) {
    await tx.insert(layers).values(
      kept.map(({ entries, userId }) => ({
        ...keyOf({ kind: "view", viewId }),
        entries,
        userId,
        workspaceId,
      })),
    );
  }
};
