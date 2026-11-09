/**
 * Reading and undoing the workspace's activity (`activity`, `@repo/contract/activity`); writing
 * it is `./activity-log`'s. The log reads newest first, narrowed by object, record, kind or agent
 * session. A change someone made only for themselves (a Just-me layer's) is shown to them alone.
 *
 * Undo is an exhaustive switch over the kinds (`planOf`, `undoConfig`): a record edit writes its
 * values before back, guarded by the values it wrote (`revertRecordUpdates`); a layer change puts
 * back each path not changed since (`undoLayerChange`), a workspace plugin's only while the plugin
 * wasn't deleted since (`pluginDeletedSince`); a view's rename, move or delete is reverted
 * (`undoViewChange`). Creates, deletes of records and plugins, notes and schema changes aren't
 * undone. Each
 * entry is undone at most once (its undo names it, under a unique index), and undoing an undo
 * redoes the change, but for a view brought back: its undo logs `view_created`, deleted again by
 * deleting the view. People undo their own entries; owners and admins anyone's but what someone
 * changed for themselves.
 */
import { roleCeiling, scopeReaches } from "@repo/contract/access";
import type {
  ActivityBody,
  ActivityEntry,
  ActivityPage,
  ConfigActivityBody,
  ListActivityInput,
  RecordChange,
  UndoState,
} from "@repo/contract/activity/activity-schema";
import {
  ACTIVITY_VALUES_KEPT_DAYS,
  activityBodySchema,
  CLEARED_ACTIVITY_KINDS,
} from "@repo/contract/activity/activity-schema";
import type { LayerFields } from "@repo/contract/layer/layer-schema";
import { canonicalJson } from "@repo/contract/layer/layers";
import {
  manifestSummaryOf,
  WORKSPACE_PLUGIN_LAYER_PATH,
} from "@repo/contract/plugin/workspace-plugin-schema";
import { and, desc, eq, inArray, lt, lte, not, notExists, or, sql } from "@repo/db";
import type { SQL } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, crmObject, layer, view } from "@repo/db/drizzle-schema";

import { undoWorkspacePluginChange } from "../plugins/workspace-plugins";

import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope, scopeRefusal } from "../workspace/workspace-context";
import type { ActivityRow } from "./activity-log";
import type { DbExecutor } from "./db-executor";
import { badRequest, conflict, forbidden, isUniqueViolation, notFound } from "./errors";
import { undoLayerChange } from "./layers";
import { requireObjectRow } from "./metadata";
import { commentOnRecord, revertRecordUpdates } from "./records";
import { undoViewChange } from "./views";

/** An entry as listed: its row, and the singular label of the object it is about. */
interface ListedRow {
  objectLabel: string | null;
  row: ActivityRow;
}

/** An entry whose stored body parses, with what the reader needs to see it. */
interface ParsedRow extends ListedRow {
  body: ActivityBody;
}

/** Stored entries that failed to parse, already logged (once per process). */
const unreadable = new Set<string>();

/** Entries with their bodies parsed; one that no longer parses is left out (logged once). */
const parsedRows = (rows: readonly ListedRow[]): ParsedRow[] =>
  rows.flatMap((listed) => {
    const parsed = activityBodySchema.safeParse({ ...listed.row.payload, kind: listed.row.kind });
    if (parsed.success) {
      return [{ ...listed, body: parsed.data }];
    }
    if (!unreadable.has(listed.row.id)) {
      unreadable.add(listed.row.id);
      // The issue paths only: the payload holds customer data.
      console.warn(
        `[activity] unreadable entry ${listed.row.id}`,
        parsed.error.issues.map((issue) => issue.path.join(".")),
      );
    }
    return [];
  });

/**
 * The entries `workspace` reads: all but what others did only for themselves, a Just-me layer
 * change or the delete of a plugin only they had (and, for plugin and system work, which acts for
 * nobody, of anyone).
 */
const visibleTo = (workspace: Pick<WorkspaceContext, "userId">): SQL => {
  const someonesOwn = and(
    inArray(activity.kind, ["layer_updated", "plugin_deleted"]),
    sql`${activity.payload}->>'audience' = 'me'`,
  );
  const hidden = not(someonesOwn ?? sql`false`);
  return workspace.userId === null
    ? hidden
    : (or(hidden, eq(activity.userId, workspace.userId)) ?? hidden);
};

/** Where a workspace plugin change's entry keeps manifests: each side's value and its base. */
const MANIFEST_PATHS = ["after", "before"].flatMap((side) =>
  ["value", "base"].map((version) => `'{${side},${WORKSPACE_PLUGIN_LAYER_PATH},${version}}'`),
);

/**
 * The manifest at `path` of an entry's payload with each panel's body cut to its kind, all that
 * `manifestSummaryOf` reads of it; null where there is none.
 */
const bodilessManifest = (path: string) => {
  const manifest = sql`(${activity.payload} #> ${sql.raw(path)})`;
  return sql`(select ${manifest} || jsonb_build_object('panels', coalesce(jsonb_agg(panel || jsonb_build_object('body', jsonb_build_object('kind', panel->'body'->'kind'))), '[]'::jsonb))
    from jsonb_array_elements(case when jsonb_typeof(${manifest}->'panels') = 'array' then ${manifest}->'panels' else '[]'::jsonb end) as panel)`;
};

/** An entry's payload with each manifest in it bodiless (`bodilessManifest`). */
const bodilessManifests = () => {
  let payload = sql`${activity.payload}`;
  for (const path of MANIFEST_PATHS) {
    payload = sql`jsonb_set(${payload}, ${sql.raw(path)}, coalesce(${bodilessManifest(path)}, 'null'::jsonb), false)`;
  }
  return payload;
};

/**
 * An entry's payload as a list reads it: a workspace plugin change's manifests without their
 * panels' bodies, whose frames' HTML can run to hundreds of KB, cut in the database rather than
 * read whole for each entry. Undo reads the payload whole.
 */
export const listedPayload = sql<ActivityRow["payload"]>`case
  when ${activity.kind} = 'layer_updated' and ${activity.payload}->'target'->>'kind' = 'plugin'
  then ${bodilessManifests()}
  else ${activity.payload}
end`;

/** An entry's columns, its payload as `payload` reads it. */
const activityColumns = (payload: SQL<ActivityRow["payload"]> | typeof activity.payload) => ({
  actor: activity.actor,
  agentSessionId: activity.agentSessionId,
  createdAt: activity.createdAt,
  id: activity.id,
  kind: activity.kind,
  objectId: activity.objectId,
  organizationId: activity.organizationId,
  payload,
  recordId: activity.recordId,
  revertsId: activity.revertsId,
  userId: activity.userId,
});

/**
 * Entries (`ListedRow`), each with its object's label: as a list reads them (`listedPayload`), or
 * whole for an undo.
 */
const selectListed = (read: "list" | "whole") =>
  db
    .select({
      objectLabel: crmObject.labelSingular,
      row: activityColumns(read === "list" ? listedPayload : activity.payload),
    })
    .from(activity)
    .leftJoin(
      crmObject,
      and(
        eq(crmObject.organizationId, activity.organizationId),
        eq(crmObject.id, activity.objectId),
      ),
    );

/** Who undid an entry, and when (`ActivityEntry.revertedBy`). */
type RevertedBy = NonNullable<ActivityEntry["revertedBy"]>;

/** The undos of `ids` that `workspace` reads, by the id of the entry each undid. */
const revertsOf = async (workspace: WorkspaceContext, ids: readonly string[]) => {
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({
            actor: activity.actor,
            createdAt: activity.createdAt,
            id: activity.id,
            revertsId: activity.revertsId,
          })
          .from(activity)
          .where(
            and(
              eq(activity.organizationId, workspace.organizationId),
              inArray(activity.revertsId, [...ids]),
              visibleTo(workspace),
            ),
          );
  return new Map(
    rows.flatMap((row): [string, RevertedBy][] =>
      row.revertsId === null
        ? []
        : [
            [
              row.revertsId,
              { actorName: row.actor.name, createdAt: row.createdAt.toISOString(), id: row.id },
            ],
          ],
    ),
  );
};

/** The view an entry is about, if any. */
const viewIdOf = (body: ActivityBody): string | null => {
  switch (body.kind) {
    case "layer_updated": {
      return body.target.kind === "view" ? body.target.viewId : null;
    }
    case "view_created":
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

/** The names of the views that are still there, by id. */
const viewNamesOf = async (organizationId: string, ids: readonly string[]) => {
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({ id: view.id, name: view.name })
          .from(view)
          .where(and(eq(view.organizationId, organizationId), inArray(view.id, [...new Set(ids)])));
  return new Map(rows.map((row) => [row.id, row.name]));
};

/** Whether an entry changes a workspace plugin. */
const changesPlugin = (body: ActivityBody) =>
  body.kind === "layer_updated" && body.target.kind === "plugin";

/**
 * Which of `ids` change a workspace plugin deleted since: the layer each changed is gone, or was
 * made after it (by a plugin made again with its id). Read from the layers, not the delete's entry,
 * so a delete stays final whatever the log holds.
 */
const pluginDeletedSince = async (
  executor: DbExecutor,
  organizationId: string,
  ids: readonly string[],
): Promise<ReadonlySet<string>> => {
  if (ids.length === 0) {
    return new Set();
  }
  const changedLayer = executor
    .select({ id: layer.id })
    .from(layer)
    .where(
      and(
        eq(layer.organizationId, activity.organizationId),
        eq(layer.target, "plugin"),
        sql`${layer.pluginId} = ${activity.payload}->'target'->>'pluginId'`,
        sql`${layer.userId} is not distinct from (case when ${activity.payload}->>'audience' = 'me' then ${activity.userId} end)`,
        lte(layer.createdAt, activity.createdAt),
      ),
    );
  const rows = await executor
    .select({ id: activity.id })
    .from(activity)
    .where(
      and(
        eq(activity.organizationId, organizationId),
        inArray(activity.id, [...ids]),
        eq(activity.kind, "layer_updated"),
        sql`${activity.payload}->'target'->>'kind' = 'plugin'`,
        notExists(changedLayer),
      ),
    );
  return new Set(rows.map((row) => row.id));
};

/** The entries among `rows` that change a workspace plugin deleted since. */
const pluginDeletedAmong = (organizationId: string, rows: readonly ParsedRow[]) =>
  pluginDeletedSince(
    db,
    organizationId,
    rows.flatMap(({ body, row }) => (changesPlugin(body) ? [row.id] : [])),
  );

/** How `undo` refuses an entry, by why: its kind, what it is now, or who is asking. */
const REFUSAL_ERRORS = {
  BAD_REQUEST: badRequest,
  CONFLICT: conflict,
  FORBIDDEN: forbidden,
} satisfies Record<string, (message: string) => Error>;

/** Why an entry can't be undone, as `undo` refuses it (`UndoState`, with its error code). */
interface Refusal {
  code: keyof typeof REFUSAL_ERRORS;
  reason: string;
}

/** A record update's changes that changed a value: the ones its undo writes back. */
const realChanges = (changes: readonly RecordChange[]) =>
  changes.filter((change) => canonicalJson(change.before) !== canonicalJson(change.after));

const refused = (reason: string): Refusal => ({ code: "BAD_REQUEST", reason });

const CLEARED = refused(
  `Its values were cleared after ${ACTIVITY_VALUES_KEPT_DAYS} days, so it can't be undone.`,
);
const PLUGIN_DELETED: Refusal = {
  code: "CONFLICT",
  reason: "Its plugin was deleted since, and a delete is final.",
};

/** Why an entry of its kind can't be undone; null when its kind can be. */
const kindRefusal = (body: ActivityBody): Refusal | null => {
  switch (body.kind) {
    case "record_updated": {
      if (body.cleared === true) {
        return CLEARED;
      }
      return realChanges(body.changes).length === 0
        ? refused("It set values the fields already held: there is nothing to undo.")
        : null;
    }
    case "layer_updated":
    case "view_deleted": {
      return body.cleared === true ? CLEARED : null;
    }
    case "view_updated": {
      return null;
    }
    case "record_created": {
      return refused("A created record isn't undone: delete it instead.");
    }
    case "view_created": {
      return refused("A created view isn't undone: delete it instead.");
    }
    case "record_deleted": {
      return refused("A deleted record can't be brought back.");
    }
    case "comment": {
      return refused("A note isn't a change to undo.");
    }
    case "schema_changed": {
      return refused("A schema change can't be undone.");
    }
    case "records_imported": {
      return refused(
        "An import isn't undone as a whole: undo the edits it returned, delete the records it added.",
      );
    }
    case "plugin_deleted": {
      return refused("A deleted plugin can't be brought back.");
    }
    default: {
      throw body satisfies never;
    }
  }
};

/** Whether the call acts for an owner or admin now, with a credential holding admin. */
const actsAsAdmin = (workspace: WorkspaceContext) =>
  scopeReaches(roleCeiling(workspace.role), "admin") && hasScope(workspace, "admin");

/**
 * Why `workspace` may not undo an entry: a read-only credential undoes nothing; someone's own
 * layer change is theirs alone to undo; an entry about what is everyone's (a shared layer, a view)
 * is owners' and admins', as making it is; a record edit is its person's, or owners' and admins'.
 */
const permissionRefusal = (
  workspace: WorkspaceContext,
  { body, row }: ParsedRow,
): Refusal | null => {
  if (!hasScope(workspace, "write")) {
    return { code: "FORBIDDEN", reason: scopeRefusal(workspace, "write") };
  }
  const own = row.userId !== null && row.userId === workspace.userId;
  if (body.kind === "layer_updated" && body.audience === "me") {
    return own ? null : { code: "FORBIDDEN", reason: "Only the person who made it can undo it." };
  }
  const everyones = body.kind !== "record_updated";
  if (actsAsAdmin(workspace) || (own && !everyones)) {
    return null;
  }
  return {
    code: "FORBIDDEN",
    reason: everyones
      ? "Only workspace owners and admins can undo a change made for everyone."
      : "Only the person who made it, or a workspace owner or admin, can undo it.",
  };
};

/** What an entry is now: who undid it, and whether the plugin it changed was deleted since. */
interface EntryNow {
  pluginDeleted: boolean;
  revertedBy: RevertedBy | undefined;
}

/** Why `workspace` can't undo an entry now; null when it can. */
const refusalOf = (
  workspace: WorkspaceContext,
  entry: ParsedRow,
  { pluginDeleted, revertedBy }: EntryNow,
): Refusal | null => {
  if (revertedBy) {
    return { code: "CONFLICT", reason: `${revertedBy.actorName} undid it already.` };
  }
  return (
    kindRefusal(entry.body) ??
    (pluginDeleted ? PLUGIN_DELETED : permissionRefusal(workspace, entry))
  );
};

const undoStateOf = (refusal: Refusal | null): UndoState =>
  refusal === null ? { undoable: true } : { reason: refusal.reason, undoable: false };

/** Each path's entry with its manifests summed up (`manifestSummaryOf`). */
const summarizedManifests = (fields: LayerFields): LayerFields =>
  Object.fromEntries(
    Object.entries(fields).map(([path, { base, value }]) => [
      path,
      base === undefined
        ? { value: manifestSummaryOf(value) }
        : { base: manifestSummaryOf(base), value: manifestSummaryOf(value) },
    ]),
  );

/**
 * An entry's body as `workspace` reads it (its undo reads the stored body): a deleted view's
 * layers are everyone's and the reader's own, never another person's Just-me settings; a workspace
 * plugin's manifests are summed up, without their panels' bodies.
 */
const bodyFor = (workspace: WorkspaceContext, body: ActivityBody): ActivityBody => {
  switch (body.kind) {
    case "view_deleted": {
      return {
        ...body,
        layers: body.layers.filter(({ userId }) => userId === null || userId === workspace.userId),
      };
    }
    case "layer_updated": {
      return body.target.kind === "plugin"
        ? {
            ...body,
            after: summarizedManifests(body.after),
            before: summarizedManifests(body.before),
          }
        : body;
    }
    default: {
      return body;
    }
  }
};

/** Entries as `workspace` reads them, in the order given: who undid each, its view, its undo. */
const toEntries = async (
  workspace: WorkspaceContext,
  rows: readonly ParsedRow[],
): Promise<ActivityEntry[]> => {
  const viewIds = rows.flatMap(({ body }) => viewIdOf(body) ?? []);
  const [reverts, viewNames, pluginDeleted] = await Promise.all([
    revertsOf(
      workspace,
      rows.map(({ row }) => row.id),
    ),
    viewNamesOf(workspace.organizationId, viewIds),
    pluginDeletedAmong(workspace.organizationId, rows),
  ]);
  return rows.map((entry) => {
    const { body, objectLabel, row } = entry;
    const revertedBy = reverts.get(row.id);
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
      revertedBy: revertedBy ?? null,
      revertsId: row.revertsId,
      undo: undoStateOf(
        refusalOf(workspace, entry, { pluginDeleted: pluginDeleted.has(row.id), revertedBy }),
      ),
      viewName: viewId === null ? null : (viewNames.get(viewId) ?? null),
    };
  });
};

/**
 * The workspace's activity as `workspace` reads it, newest first (`created_at desc, id desc`), a
 * page at a time: `cursor` is the last entry of the page before. A record is named with its object
 * (BAD_REQUEST otherwise); an object by id or slug (NOT_FOUND naming its objects' slugs).
 */
export const listActivity = async (
  workspace: WorkspaceContext,
  input: ListActivityInput,
): Promise<ActivityPage> => {
  if (input.recordId !== undefined && input.object === undefined) {
    throw badRequest("Name the record's object (object) with its recordId.");
  }
  const object =
    input.object === undefined
      ? null
      : await requireObjectRow(db, workspace.organizationId, input.object);
  const conditions: (SQL | undefined)[] = [
    eq(activity.organizationId, workspace.organizationId),
    visibleTo(workspace),
    object === null ? undefined : eq(activity.objectId, object.id),
    input.recordId === undefined ? undefined : eq(activity.recordId, input.recordId),
    input.kinds === undefined ? undefined : inArray(activity.kind, input.kinds),
    input.agentSession === undefined ? undefined : eq(activity.agentSessionId, input.agentSession),
  ];
  if (input.cursor !== undefined) {
    // A subquery, not the cursor's time read back: JavaScript dates drop Postgres' microseconds.
    const at = db
      .select({ createdAt: activity.createdAt, id: activity.id })
      .from(activity)
      .where(
        and(eq(activity.organizationId, workspace.organizationId), eq(activity.id, input.cursor)),
      );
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

/** Leaves a note on a record (`commentOnRecord`): its entry, as `workspace` reads it. */
export const commentOn = async (
  workspace: WorkspaceContext,
  input: { message: string; object: string; recordId: string },
) => {
  const row = await commentOnRecord(workspace, input);
  const object = await requireObjectRow(db, workspace.organizationId, row.objectId ?? input.object);
  const [entry] = await toEntries(
    workspace,
    parsedRows([{ objectLabel: object.labelSingular, row }]),
  );
  if (!entry) {
    throw new Error("The comment's entry didn't parse.");
  }
  return { entry };
};

type RecordUpdateEntry = ParsedRow & {
  body: Extract<ActivityBody, { kind: "record_updated" }>;
  recordId: string;
};
type ConfigEntry = ParsedRow & { body: ConfigActivityBody };

/** What `undo` was asked to undo, by how: in a data source, or in our own database. */
interface UndoPlan {
  config: ConfigEntry[];
  records: RecordUpdateEntry[];
}

/** Sorts each entry to its undo, by kind (`kindRefusal` turned the others away already). */
const planOf = (entries: readonly ParsedRow[]): UndoPlan => {
  const plan: UndoPlan = { config: [], records: [] };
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
      case "layer_updated":
      case "view_updated":
      case "view_deleted": {
        plan.config.push({ ...entry, body });
        break;
      }
      case "comment":
      case "plugin_deleted":
      case "record_created":
      case "record_deleted":
      case "records_imported":
      case "schema_changed":
      case "view_created": {
        throw badRequest(kindRefusal(body)?.reason ?? "It can't be undone.");
      }
      default: {
        throw body satisfies never;
      }
    }
  }
  return plan;
};

/** Undoes record edits of one object, one entry per record, in its data source. */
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

/** Undoes one config entry inside `tx`, by kind; its undo's entry ids. */
const undoConfig = async (
  tx: DbExecutor,
  workspace: WorkspaceContext,
  { body, row }: ConfigEntry,
): Promise<string[]> => {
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
      // Again with its layer locked: a delete that committed meanwhile would come back otherwise.
      const deleted = await pluginDeletedSince(tx, workspace.organizationId, [row.id]);
      if (deleted.size > 0) {
        throw conflict(`Can't undo ${row.id}: ${PLUGIN_DELETED.reason}`);
      }
      return activityIds;
    }
    case "view_updated":
    case "view_deleted": {
      if (row.objectId === null) {
        throw notFound("That view's object is gone.");
      }
      return undoViewChange(tx, workspace, { body, id: row.id, objectId: row.objectId });
    }
    case "view_created": {
      throw badRequest(kindRefusal(body)?.reason ?? "It can't be undone.");
    }
    default: {
      throw body satisfies never;
    }
  }
};

/**
 * Undoes config entries (views, layers) in one transaction of our database, newest first, so
 * undoing a run of changes to one path ends where it started. All or none. A second undo of an
 * entry meanwhile is CONFLICT (`reverts_id` is unique).
 */
const undoConfigChanges = async (workspace: WorkspaceContext, entries: readonly ConfigEntry[]) => {
  const newestFirst = entries.toSorted(
    (a, b) =>
      b.row.createdAt.getTime() - a.row.createdAt.getTime() || (a.row.id < b.row.id ? 1 : -1),
  );
  try {
    return await db.transaction(async (tx) => {
      const ids: string[] = [];
      for (const entry of newestFirst) {
        ids.push(...(await undoConfig(tx, workspace, entry)));
      }
      return ids;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict("It was undone already.");
    }
    throw error;
  }
};

/**
 * Undoes entries of the activity log, all or none (see the module comment): record edits of one
 * object, or changes to views and layouts, not both at once. NOT_FOUND for an entry the caller
 * doesn't read; an entry that can't be undone refuses the call with why (FORBIDDEN, CONFLICT,
 * BAD_REQUEST). Returns the entries the undo logged.
 */
export const undoActivity = async (
  workspace: WorkspaceContext,
  input: { activityIds: readonly string[] },
) => {
  const ids = [...new Set(input.activityIds)];
  const rows = parsedRows(
    await selectListed("whole").where(
      and(
        eq(activity.organizationId, workspace.organizationId),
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
  const [reverts, pluginDeleted] = await Promise.all([
    revertsOf(workspace, ids),
    pluginDeletedAmong(workspace.organizationId, rows),
  ]);
  for (const entry of rows) {
    const refusal = refusalOf(workspace, entry, {
      pluginDeleted: pluginDeleted.has(entry.row.id),
      revertedBy: reverts.get(entry.row.id),
    });
    if (refusal !== null) {
      throw REFUSAL_ERRORS[refusal.code](`Can't undo ${entry.row.id}: ${refusal.reason}`);
    }
  }
  const plan = planOf(rows);
  if (plan.records.length > 0 && plan.config.length > 0) {
    throw badRequest("Undo record changes and view or layout changes in separate calls.");
  }
  return {
    activityIds:
      plan.records.length > 0
        ? await undoRecordEdits(workspace, plan.records)
        : await undoConfigChanges(workspace, plan.config),
  };
};

/** Entries one statement of the prune clears, so no statement holds many rows locked long. */
const PRUNE_BATCH = 1000;
/** How long a run keeps clearing: inside its route's `maxDuration`, with room to answer. */
const PRUNE_BUDGET_MS = 240_000;

/**
 * An entry the prune has yet to clear. Its kinds are inlined, not bound, so the planner can match
 * it to the partial index `activity_uncleared_idx`, whose predicate is this one.
 */
const uncleared = sql`${activity.kind} in (${sql.raw(
  CLEARED_ACTIVITY_KINDS.map((kind) => `'${kind}'`).join(", "),
)}) and not (${activity.payload} ? 'cleared')`;

/**
 * An entry's payload with its values cleared: a record entry keeps each change's field, its values
 * null; a layer entry keeps its target, its settings emptied; a view delete keeps the view, not
 * its layers.
 */
const clearedPayload = sql`(case ${activity.kind}
  when 'layer_updated' then ${activity.payload} || '{"after": {}, "before": {}}'::jsonb
  when 'view_deleted' then ${activity.payload} || '{"layers": []}'::jsonb
  else jsonb_set(${activity.payload}, '{changes}', coalesce((
    select jsonb_agg(jsonb_build_object('attributeId', change->'attributeId', 'after', null) ||
      case when ${activity.kind} = 'record_updated' then '{"before": null}'::jsonb else '{}'::jsonb end)
    from jsonb_array_elements(${activity.payload}->'changes') as change
  ), '[]'::jsonb))
end) || '{"cleared": true}'::jsonb`;

/**
 * Clears the values entries logged (`ACTIVITY_VALUES_KEPT_DAYS` before `now`, `clearedPayload`):
 * record values with their evidence, layer settings and deleted views' layers, since a filter can
 * quote a customer's values. Each entry is marked `cleared` (no longer undoable), and customer
 * data then stays in its own database only. A batch at a time until none are due or `budgetMs` ran
 * out; the next run carries on. Returns how many entries it cleared.
 */
export const clearOldActivityValues = async (
  now: Date = new Date(),
  budgetMs: number = PRUNE_BUDGET_MS,
) => {
  const cutoff = new Date(now.getTime() - ACTIVITY_VALUES_KEPT_DAYS * 24 * 60 * 60 * 1000);
  const deadline = Date.now() + budgetMs;
  let cleared = 0;
  while (Date.now() < deadline) {
    const due = db
      .select({ id: activity.id })
      .from(activity)
      .where(and(uncleared, lt(activity.createdAt, cutoff)))
      .limit(PRUNE_BATCH);
    const rows = await db
      .update(activity)
      .set({ payload: clearedPayload })
      .where(inArray(activity.id, due))
      .returning({ id: activity.id });
    cleared += rows.length;
    if (rows.length < PRUNE_BATCH) {
      break;
    }
  }
  return cleared;
};
