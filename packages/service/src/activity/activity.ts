import { foldFeed } from "@repo/contract/activity/activity-feed";
import type {
  ActivityBody,
  ActivityFeedRow,
  ListActivityInput,
  RecordChange,
  UndoneBy,
  UndoRefusalCode,
  UndoState,
} from "@repo/contract/activity/activity-schema";
import {
  ACTIVITY_VALUES_KEPT_DAYS,
  activityBodySchema,
  HOME_FEED_SIZE,
} from "@repo/contract/activity/activity-schema";
import type { LayerEntries } from "@repo/contract/layer/layer-schema";
import {
  manifestSummaryOf,
  WORKSPACE_PLUGIN_LAYER_PATH,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { runInOrder } from "@repo/contract/run-in-order";
import { sameJson } from "@repo/contract/value/value-text";
import { and, desc, eq, inArray, lt, lte, not, notExists, or, sql } from "@repo/db";
import type { SQL } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { activity, layers, objects, unclearedActivity, views } from "@repo/db/drizzle-schema";
import { getColumns } from "drizzle-orm";

import type { Refusal } from "../errors.ts";
import {
  badRequest,
  conflict,
  isUniqueViolation,
  notFound,
  refusalError,
  warnUnreadableOnce,
} from "../errors.ts";
import { undoFieldChange, undoFieldOrder } from "../field/fields.ts";
import { undoLayerChange } from "../layer/layers.ts";
import { requireObjectRow } from "../object/metadata.ts";
import { undoObjectChange, undoObjectOrder } from "../object/objects.ts";
import { undoWorkspacePluginChange } from "../plugin/workspace-plugins.ts";
import { undoSeed } from "../record/record-seed.ts";
import { addRecordNote, revertRecordUpdates } from "../record/record-writes.ts";
import { undoViewUnpublish } from "../view-link/view-links.ts";
import { undoViewDelete, undoViewOrder, undoViewUpdate } from "../view/views.ts";
import { adminRefusal, hasScope, scopeRefusal } from "../workspace/procedure-access.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import type { ActivityRow } from "./activity-log.ts";

interface ListedRow {
  objectLabel: string | null;
  row: ActivityRow;
}

interface ParsedRow extends ListedRow {
  body: ActivityBody;
}

const parsedRows = (rows: readonly ListedRow[]) =>
  rows.flatMap((listed) => {
    const parsed = activityBodySchema.safeParse({ ...listed.row.payload, kind: listed.row.kind });

    if (parsed.success) {
      return [{ ...listed, body: parsed.data }];
    }

    warnUnreadableOnce("activity", `entry ${listed.row.id}`, parsed.error);

    return [];
  });

const visibleTo = (workspace: Pick<WorkspaceContext, "userId">) => {
  const someonesOwn = and(
    inArray(activity.kind, ["layer_updated", "plugin_deleted"]),
    sql`${activity.payload}->>'audience' = 'me'`,
  );

  const hidden = not(someonesOwn) ?? sql`true`;

  return or(hidden, eq(activity.userId, workspace.userId)) ?? hidden;
};

const MANIFEST_PATHS = ["after", "before"].flatMap((side) =>
  ["value", "base"].map((version) => `'{${side},${WORKSPACE_PLUGIN_LAYER_PATH},${version}}'`),
);

const bodilessManifest = (path: string) => {
  const manifest = sql`(${activity.payload} #> ${sql.raw(path)})`;

  return sql`(select ${manifest} || jsonb_build_object('panels', coalesce(jsonb_agg(panel || jsonb_build_object('body', jsonb_build_object('kind', panel->'body'->'kind'))), '[]'::jsonb))
    from jsonb_array_elements(case when jsonb_typeof(${manifest}->'panels') = 'array' then ${manifest}->'panels' else '[]'::jsonb end) as panel)`;
};

const bodilessManifests = () => {
  let payload = sql`${activity.payload}`;

  for (const path of MANIFEST_PATHS) {
    payload = sql`jsonb_set(${payload}, ${sql.raw(path)}, coalesce(${bodilessManifest(path)}, 'null'::jsonb), false)`;
  }

  return payload;
};

export const listedPayload = sql<ActivityRow["payload"]>`case
  when ${activity.kind} = 'layer_updated' and ${activity.payload}->'target'->>'kind' = 'plugin'
  then ${bodilessManifests()}
  else ${activity.payload}
end`;

const selectListed = (read: "list" | "whole") =>
  db
    .select({
      objectLabel: objects.labelSingular,
      row: { ...getColumns(activity), payload: read === "list" ? listedPayload : activity.payload },
    })
    .from(activity)
    .leftJoin(
      objects,
      and(eq(objects.workspaceId, activity.workspaceId), eq(objects.id, activity.objectId)),
    );

const revertsOf = async (workspace: WorkspaceContext, ids: readonly string[]) => {
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({
            actor: activity.actor,
            createdAt: activity.createdAt,
            id: activity.id,
            revertsActivityId: activity.revertsActivityId,
          })
          .from(activity)
          .where(
            and(
              eq(activity.workspaceId, workspace.workspaceId),
              inArray(activity.revertsActivityId, [...ids]),
              visibleTo(workspace),
            ),
          );

  return new Map(
    rows.flatMap((row) =>
      row.revertsActivityId === null
        ? []
        : [
            [
              row.revertsActivityId,
              { actorName: row.actor.name, createdAt: row.createdAt.toISOString(), id: row.id },
            ],
          ],
    ),
  ) satisfies ReadonlyMap<string, UndoneBy>;
};

const viewIdOf = (body: ActivityBody) => {
  switch (body.kind) {
    case "layer_updated": {
      return body.target.kind === "view" ? body.target.viewId : null;
    }

    case "view_created":
    case "view_published":
    case "view_unpublished":
    case "view_updated": {
      return body.viewId;
    }

    case "view_deleted": {
      return body.view.id;
    }

    default: {
      return null;
    }
  }
};

const viewNamesOf = async (workspaceId: string, ids: readonly string[]) => {
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({ id: views.id, name: views.name })
          .from(views)
          .where(and(eq(views.workspaceId, workspaceId), inArray(views.id, [...new Set(ids)])));

  return new Map(rows.map((row) => [row.id, row.name]));
};

const changesPlugin = (body: ActivityBody) =>
  body.kind === "layer_updated" && body.target.kind === "plugin";

const pluginDeletedSince = async (
  executor: DbExecutor,
  workspaceId: string,
  ids: readonly string[],
) => {
  if (ids.length === 0) {
    return new Set() satisfies ReadonlySet<string>;
  }

  const changedLayer = executor
    .select({ id: layers.id })
    .from(layers)
    .where(
      and(
        eq(layers.workspaceId, activity.workspaceId),
        eq(layers.targetKind, "plugin"),
        sql`${layers.pluginId} = ${activity.payload}->'target'->>'pluginId'`,
        sql`${layers.userId} is not distinct from (case when ${activity.payload}->>'audience' = 'me' then ${activity.userId} end)`,
        lte(layers.createdAt, activity.createdAt),
      ),
    );

  const rows = await executor
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(
        eq(activity.workspaceId, workspaceId),
        inArray(activity.id, [...ids]),
        eq(activity.kind, "layer_updated"),
        sql`${activity.payload}->'target'->>'kind' = 'plugin'`,
        notExists(changedLayer),
      ),
    );

  return new Set(rows.map((row) => row.id)) satisfies ReadonlySet<string>;
};

const pluginDeletedAmong = async (workspaceId: string, rows: readonly ParsedRow[]) =>
  await pluginDeletedSince(
    db,
    workspaceId,
    rows.flatMap(({ body, row }) => (changesPlugin(body) ? [row.id] : [])),
  );

type Refused = Extract<UndoState, { state: "refused" }>;

const refused = (code: UndoRefusalCode, reason: string) =>
  ({
    code,
    reason,
    state: "refused",
  }) satisfies Refused;

const CLEARED = refused(
  "cleared",
  `Its values were cleared after ${ACTIVITY_VALUES_KEPT_DAYS} days, so it can't be undone.`,
);

const PLUGIN_DELETED = refused(
  "plugin_deleted",
  "Its plugin was deleted since, and a delete is final.",
);

type Kept<TBody> = TBody extends { cleared: true } ? never : TBody;

type UndoableBody = Kept<
  Extract<
    ActivityBody,
    {
      kind:
        | "field_updated"
        | "layer_updated"
        | "object_updated"
        | "order_updated"
        | "record_updated"
        | "records_seeded"
        | "view_deleted"
        | "view_unpublished"
        | "view_updated";
    }
  >
>;

type Verdict =
  | Exclude<UndoState, { state: "undoable" }>
  | { body: UndoableBody; state: "undoable" };

const realChanges = (changes: readonly RecordChange[]) =>
  changes.filter((change) => !sameJson(change.before, change.after));

const undoable = (body: UndoableBody) => ({ body, state: "undoable" }) satisfies Verdict;

const FINAL_REASONS = {
  plugin_deleted: "A deleted plugin can't be brought back.",
  record_created: "A created record isn't undone: delete it instead.",
  record_deleted: "A deleted record can't be brought back.",
  records_imported:
    "An import isn't undone as a whole: undo the edits it returned, delete the records it added.",
  note_added: "A note isn't a change to undo.",
  records_unseeded: "Seed again to bring test records back.",
  schema_changed: "A schema change can't be undone.",
  view_created: "A created view isn't undone: delete it instead.",
  view_published: "A published link isn't undone: revoke it instead.",
} as const;

type FinalBody = Extract<ActivityBody, { kind: keyof typeof FINAL_REASONS }>;

const isFinal = (body: ActivityBody): body is FinalBody => Object.hasOwn(FINAL_REASONS, body.kind);

const byKind = (body: ActivityBody) => {
  if (isFinal(body)) {
    return refused("final", FINAL_REASONS[body.kind]);
  }

  switch (body.kind) {
    case "record_updated": {
      if (body.cleared === true) {
        return CLEARED;
      }

      return realChanges(body.changes).length === 0
        ? refused("no_change", "It set values the fields already held: there is nothing to undo.")
        : undoable(body);
    }

    case "layer_updated":
    case "view_deleted": {
      return body.cleared === true ? CLEARED : undoable(body);
    }

    case "field_updated":
    case "object_updated":
    case "order_updated":
    case "view_unpublished":
    case "view_updated": {
      return undoable(body);
    }

    case "records_seeded": {
      return body.recordIds.length === 0
        ? refused("no_change", "It added no records: there is nothing to undo.")
        : undoable(body);
    }

    case "sql_executed": {
      return refused("final", "SQL the console ran can't be undone: run SQL that reverses it.");
    }

    default: {
      const exhaustive: never = body;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const undoableByMaker = (body: ActivityBody) =>
  body.kind === "record_updated" ||
  body.kind === "records_seeded" ||
  body.kind === "field_updated" ||
  body.kind === "object_updated" ||
  (body.kind === "order_updated" && body.list !== "views");

const personalLayer = (body: ActivityBody) =>
  body.kind === "layer_updated" && body.audience === "me" && body.target.kind !== "plugin";

const permissionRefusal = (workspace: WorkspaceContext, { body, row }: ParsedRow) => {
  const own = row.userId === workspace.userId;

  if (personalLayer(body)) {
    return own ? null : refused("forbidden", "Only the person who made it can undo it.");
  }

  if (!hasScope(workspace, "write")) {
    return refused("forbidden", scopeRefusal(workspace, "write"));
  }

  if (body.kind === "layer_updated" && body.audience === "me") {
    return own ? null : refused("forbidden", "Only the person who made it can undo it.");
  }

  const makers = undoableByMaker(body);

  if (adminRefusal(workspace, "undo it") === null || (own && makers)) {
    return null;
  }

  return refused(
    "forbidden",
    makers
      ? "Only the person who made it, or a workspace owner or admin, can undo it."
      : "Only workspace owners and admins can undo a change made for everyone.",
  );
};

interface EntryNow {
  pluginDeleted: boolean;
  undoneBy: UndoneBy | undefined;
}

const verdictOf = (
  workspace: WorkspaceContext,
  entry: ParsedRow,
  { pluginDeleted, undoneBy }: EntryNow,
) => {
  if (undoneBy !== undefined) {
    return { by: undoneBy, state: "undone" } satisfies Verdict;
  }

  const kind = byKind(entry.body);

  if (kind.state !== "undoable") {
    return kind;
  }

  return (pluginDeleted ? PLUGIN_DELETED : permissionRefusal(workspace, entry)) ?? kind;
};

const verdictsOf = async (workspace: WorkspaceContext, rows: readonly ParsedRow[]) => {
  const [reverts, pluginDeleted] = await Promise.all([
    revertsOf(
      workspace,
      rows.map(({ row }) => row.id),
    ),
    pluginDeletedAmong(workspace.workspaceId, rows),
  ]);

  return rows.map((entry) => ({
    entry,
    verdict: verdictOf(workspace, entry, {
      pluginDeleted: pluginDeleted.has(entry.row.id),
      undoneBy: reverts.get(entry.row.id),
    }),
  }));
};

const undoStateOf = (verdict: Verdict) =>
  (verdict.state === "undoable" ? { state: "undoable" } : verdict) satisfies UndoState;

const ERROR_CODES = {
  cleared: "BAD_REQUEST",
  final: "BAD_REQUEST",
  forbidden: "FORBIDDEN",
  no_change: "BAD_REQUEST",
  plugin_deleted: "CONFLICT",
} as const satisfies Record<UndoRefusalCode, Refusal["code"]>;

const cantUndo = (
  { id, several }: { id: string; several: boolean },
  verdict: Exclude<Verdict, { state: "undoable" }>,
) => {
  const prefix = several ? `Can't undo ${id}` : "Can't undo";

  return verdict.state === "undone"
    ? conflict(`${prefix}: ${verdict.by.actorName} undid it already.`)
    : refusalError({ code: ERROR_CODES[verdict.code], reason: `${prefix}: ${verdict.reason}` });
};

const summarizedManifests = (entries: LayerEntries) =>
  Object.fromEntries(
    Object.entries(entries).map(([path, { base, value }]) => [
      path,
      base === undefined
        ? { value: manifestSummaryOf(value) }
        : { base: manifestSummaryOf(base), value: manifestSummaryOf(value) },
    ]),
  );

const bodyFor = (workspace: WorkspaceContext, body: ActivityBody) => {
  switch (body.kind) {
    case "view_deleted": {
      return body.cleared === true
        ? body
        : {
            ...body,
            layers: body.layers.filter(
              ({ userId }) => userId === null || userId === workspace.userId,
            ),
          };
    }

    case "layer_updated": {
      return body.cleared === true || body.target.kind !== "plugin"
        ? body
        : {
            ...body,
            after: summarizedManifests(body.after),
            before: summarizedManifests(body.before),
          };
    }

    default: {
      return body;
    }
  }
};

const toEntries = async (workspace: WorkspaceContext, rows: readonly ParsedRow[]) => {
  const [judged, viewNames] = await Promise.all([
    verdictsOf(workspace, rows),
    viewNamesOf(
      workspace.workspaceId,
      rows.flatMap(({ body }) => viewIdOf(body) ?? []),
    ),
  ]);

  return judged.map(({ entry: { body, objectLabel, row }, verdict }) => {
    const viewId = viewIdOf(body);

    return {
      ...bodyFor(workspace, body),
      actor: row.actor,
      agentSessionId: row.agentSessionId,
      createdAt: row.createdAt.toISOString(),
      id: row.id,
      objectId: row.objectId,
      objectLabel,
      recordId: row.recordId,
      revertsActivityId: row.revertsActivityId,
      undo: undoStateOf(verdict),
      viewName: viewId === null ? null : (viewNames.get(viewId) ?? null),
    };
  });
};

export const listActivity = async (workspace: WorkspaceContext, input: ListActivityInput) => {
  if (input.recordId !== undefined && input.object === undefined) {
    throw badRequest("Name the record's object (object) with its recordId.");
  }

  const object =
    input.object === undefined
      ? null
      : await requireObjectRow(db, workspace.workspaceId, input.object);

  const conditions: (SQL | undefined)[] = [
    eq(activity.workspaceId, workspace.workspaceId),
    visibleTo(workspace),
    object === null ? undefined : eq(activity.objectId, object.id),
    input.recordId === undefined ? undefined : eq(activity.recordId, input.recordId),
    input.kinds === undefined ? undefined : inArray(activity.kind, input.kinds),
    input.agentSession === undefined ? undefined : eq(activity.agentSessionId, input.agentSession),
  ];

  if (input.cursor !== undefined) {
    const at = db
      .select({ createdAt: activity.createdAt, id: activity.id })
      .from(activity)
      .where(and(eq(activity.workspaceId, workspace.workspaceId), eq(activity.id, input.cursor)));

    conditions.push(sql`(${activity.createdAt}, ${activity.id}) < (${at})`);
  }

  const rows = await selectListed("list")
    .where(and(...conditions))
    .orderBy(desc(activity.createdAt), desc(activity.id))
    .limit(input.limit + 1);

  const page = rows.slice(0, input.limit);
  const last = page.at(-1);

  return {
    entries: await toEntries(workspace, parsedRows(page)),
    nextCursor: rows.length > input.limit && last ? last.row.id : null,
  };
};

const FEED_READ = 50;
const FEED_READS = 6;

interface FeedRead {
  cursor?: string;
  left: number;
  rows: readonly ActivityFeedRow[];
}

const readFeed = async (workspace: WorkspaceContext, { cursor, left, rows }: FeedRead) => {
  const page = await listActivity(workspace, { cursor, limit: FEED_READ });
  const folded = foldFeed(page.entries, rows);

  if (folded.length > HOME_FEED_SIZE || page.nextCursor === null || left === 1) {
    return folded;
  }

  return await readFeed(workspace, { cursor: page.nextCursor, left: left - 1, rows: folded });
};

/**
 * Home's feed, folded as it is read, so a page is whole rows however many entries a run took:
 * it reads on until a row past the last starts, the log ends, or `FEED_READS` reads are spent.
 */
export const listFeed = async (workspace: WorkspaceContext) => {
  const rows = await readFeed(workspace, { left: FEED_READS, rows: [] });

  return { rows: rows.slice(0, HOME_FEED_SIZE) };
};

export const addNote = async (
  workspace: WorkspaceContext,
  input: { message: string; object: string; recordId: string },
) => {
  const [entry] = await toEntries(workspace, parsedRows([await addRecordNote(workspace, input)]));

  if (!entry) {
    throw new Error("The note's entry didn't parse.");
  }

  return { entry };
};

type UndoableEntry = ListedRow & { body: UndoableBody };

type RecordUpdateEntry = UndoableEntry & {
  body: Extract<UndoableBody, { kind: "record_updated" }>;
  recordId: string;
};

type SeedEntry = UndoableEntry & { body: Extract<UndoableBody, { kind: "records_seeded" }> };

type ConfigEntry = UndoableEntry & {
  body: Exclude<UndoableBody, { kind: "record_updated" | "records_seeded" }>;
};

interface UndoPlan {
  config: ConfigEntry[];
  records: RecordUpdateEntry[];
  seeds: SeedEntry[];
}

const planOf = (entries: readonly UndoableEntry[]) => {
  const plan: UndoPlan = { config: [], records: [], seeds: [] };

  for (const entry of entries) {
    const { body } = entry;

    switch (body.kind) {
      case "record_updated": {
        if (entry.row.recordId === null) {
          throw badRequest(`Can't undo ${entry.row.id}: it names no record.`);
        }

        plan.records.push({ ...entry, body, recordId: entry.row.recordId });
        break;
      }

      case "records_seeded": {
        plan.seeds.push({ ...entry, body });
        break;
      }

      case "field_updated":
      case "layer_updated":
      case "object_updated":
      case "order_updated":
      case "view_unpublished":
      case "view_updated":
      case "view_deleted": {
        plan.config.push({ ...entry, body });
        break;
      }

      default: {
        const exhaustive: never = body;
        throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
      }
    }
  }

  return plan;
};

const undoRecordEdits = async (
  workspace: WorkspaceContext,
  entries: readonly RecordUpdateEntry[],
) => {
  const objectIds = new Set(entries.map(({ row }) => row.objectId));
  const [objectId] = objectIds;

  if (objectIds.size > 1 || objectId === undefined || objectId === null) {
    throw badRequest("Undo one object's record changes at a time.");
  }

  const reverts = entries.map(({ body, recordId, row }) => ({
    changes: realChanges(body.changes),
    entryId: row.id,
    recordId,
  }));

  if (new Set(reverts.map((revert) => revert.recordId)).size !== reverts.length) {
    throw badRequest("Undo one change per record at a time, the latest first.");
  }

  const { activityIds } = await revertRecordUpdates(workspace, objectId, reverts);

  return activityIds;
};

const undoConfig = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  { body, row }: ConfigEntry,
  several: boolean,
) => {
  switch (body.kind) {
    case "layer_updated": {
      if (body.target.kind !== "plugin") {
        const written = await undoLayerChange(tx, workspace, row.id, body);

        return written.activityIds;
      }

      const activityIds = await undoWorkspacePluginChange(tx, workspace, {
        change: body,
        entryId: row.id,
        pluginId: body.target.pluginId,
      });

      const deleted = await pluginDeletedSince(tx, workspace.workspaceId, [row.id]);

      if (deleted.size > 0) {
        throw cantUndo({ id: row.id, several }, PLUGIN_DELETED);
      }

      return activityIds;
    }

    case "view_updated":
    case "view_deleted": {
      if (row.objectId === null) {
        throw notFound("That view's object is gone.");
      }

      return body.kind === "view_updated"
        ? await undoViewUpdate(tx, workspace, row.id, row.objectId, body)
        : await undoViewDelete(tx, workspace, row.id, row.objectId, body);
    }

    case "field_updated": {
      return await undoFieldChange(tx, workspace, row.id, body);
    }

    case "object_updated": {
      if (row.objectId === null) {
        throw notFound("That object is gone.");
      }

      return await undoObjectChange(tx, workspace, row.id, row.objectId, body);
    }

    case "order_updated": {
      if (body.list === "objects") {
        return await undoObjectOrder(tx, workspace, row.id, body.moves);
      }

      if (row.objectId === null) {
        throw notFound("That object is gone.");
      }

      return body.list === "fields"
        ? await undoFieldOrder(tx, workspace, row.id, row.objectId, body.moves)
        : await undoViewOrder(tx, workspace, row.id, row.objectId, body.moves);
    }

    case "view_unpublished": {
      if (row.objectId === null) {
        throw notFound("That link's object is gone.");
      }

      return await undoViewUnpublish(tx, workspace, row.id, row.objectId, body);
    }

    default: {
      const exhaustive: never = body;
      throw new Error(`Unhandled: ${JSON.stringify(exhaustive)}`);
    }
  }
};

const undoConfigChanges = async (workspace: WorkspaceContext, entries: readonly ConfigEntry[]) => {
  const newestFirst = entries.toSorted(
    (a, b) =>
      b.row.createdAt.getTime() - a.row.createdAt.getTime() || (a.row.id < b.row.id ? 1 : -1),
  );

  try {
    return await db.transaction(async (tx) => {
      const ids: string[] = [];

      await runInOrder(newestFirst, async (entry) => {
        ids.push(...(await undoConfig(tx, workspace, entry, newestFirst.length > 1)));
      });

      return ids;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict("It was undone already.");
    }

    throw error;
  }
};

/** Refused with the verdict the list shows; a change made since is found only while undoing. */
export const undoActivity = async (
  workspace: WorkspaceContext,
  input: { activityIds: readonly string[] },
) => {
  const ids = [...new Set(input.activityIds)];

  const rows = parsedRows(
    await selectListed("whole").where(
      and(
        eq(activity.workspaceId, workspace.workspaceId),
        inArray(activity.id, ids),
        visibleTo(workspace),
      ),
    ),
  );

  const found = new Set(rows.map(({ row }) => row.id));
  const missing = ids.find((id) => !found.has(id));

  if (missing !== undefined) {
    throw notFound(`No activity entry ${missing} in this workspace.`);
  }

  const entries: UndoableEntry[] = [];

  for (const { entry, verdict } of await verdictsOf(workspace, rows)) {
    if (verdict.state !== "undoable") {
      throw cantUndo({ id: entry.row.id, several: ids.length > 1 }, verdict);
    }

    entries.push({ ...entry, body: verdict.body });
  }

  const plan = planOf(entries);

  if (plan.records.length > 0 && plan.config.length > 0) {
    throw badRequest("Undo record changes and settings changes in separate calls.");
  }

  const [seed, ...moreSeeds] = plan.seeds;

  if (seed !== undefined) {
    if (moreSeeds.length > 0 || plan.records.length > 0 || plan.config.length > 0) {
      throw badRequest("Undo a seed on its own, one at a time.");
    }

    return { activityIds: await undoSeed(workspace, seed.row, seed.body.recordIds) };
  }

  return {
    activityIds:
      plan.records.length > 0
        ? await undoRecordEdits(workspace, plan.records)
        : await undoConfigChanges(workspace, plan.config),
  };
};

const PRUNE_BATCH = 1000;
const PRUNE_BUDGET_MS = 240_000;

const clearedPayload = sql`(case ${activity.kind}
  when 'layer_updated' then ${activity.payload} || '{"after": {}, "before": {}}'::jsonb
  when 'view_deleted' then ${activity.payload} || '{"layers": []}'::jsonb
  else jsonb_set(${activity.payload}, '{changes}', coalesce((
    select jsonb_agg(jsonb_build_object('fieldId', change->'fieldId', 'after', null) ||
      case when ${activity.kind} = 'record_updated' then '{"before": null}'::jsonb else '{}'::jsonb end)
    from jsonb_array_elements(${activity.payload}->'changes') as change
  ), '[]'::jsonb))
end) || '{"cleared": true}'::jsonb`;

/** A filter can quote a customer's values. A cleared entry is no longer undoable. */
export const clearOldActivityValues = async (budgetMs = PRUNE_BUDGET_MS) => {
  const cutoff = new Date(Date.now() - ACTIVITY_VALUES_KEPT_DAYS * 24 * 60 * 60 * 1000);
  const deadline = Date.now() + budgetMs;

  const clearFrom: (cleared: number) => Promise<number> = async (cleared) => {
    if (Date.now() >= deadline) {
      return cleared;
    }

    const due = db
      .select({ id: activity.id })
      .from(activity)
      .where(and(unclearedActivity(activity), lt(activity.createdAt, cutoff)))
      .limit(PRUNE_BATCH);

    const rows = await db
      .update(activity)
      .set({ payload: clearedPayload })
      .where(inArray(activity.id, due))
      .returning({ id: activity.id });

    const total = cleared + rows.length;

    return rows.length < PRUNE_BATCH ? total : await clearFrom(total);
  };

  return await clearFrom(0);
};
