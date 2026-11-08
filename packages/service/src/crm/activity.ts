/**
 * The workspace's activity (`activity`, `@repo/contract/activity`): what record writes changed and
 * the notes left on records, logged after the change committed in its source. The log is best
 * effort (`recordActivity`): a change stands whether or not its entry was written, so an entry
 * may be missing, never a change. Read back as the home page's feed (`recentActivity`) and a
 * record's timeline (`listRecordEvents`), each newest first. What an entry's undo may do is
 * `undoability`'s, by kind.
 */
import { randomUUID } from "node:crypto";

import type { ActivityKind, RecordActivityBody } from "@repo/contract/activity/activity-schema";
import { recordActivityKindSchema } from "@repo/contract/activity/activity-schema";
import type { ActivityEntry, RecordEvent } from "@repo/contract/record/record-schema";
import { and, desc, eq, isNotNull } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { activity, crmObject } from "@repo/db/drizzle-schema";

import { withDeadline } from "../deadline";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { toRecordEvent } from "./dto";
import { requireObjectRow } from "./metadata";
import { causeOf, objectLogName } from "./write-failures";

const ACTIVITY_LIMIT = 20;
/** How long logging a write's activity may take before the write returns without it. */
const RECORD_ACTIVITY_DEADLINE_MS = 3000;

/** One entry to log: what happened (`body`) to which record. */
export interface NewActivity {
  body: RecordActivityBody;
  recordId: string;
}

const rowOf = (
  workspace: WorkspaceContext,
  objectId: string,
  { body, recordId }: NewActivity,
): typeof activity.$inferInsert & { id: string } => {
  const { kind, ...payload } = body;
  return {
    actor: workspace.actor,
    agentSessionId: workspace.agentSession?.id ?? null,
    // Made here, not by the database: a multi-row INSERT's RETURNING order isn't promised.
    id: randomUUID(),
    kind,
    objectId,
    organizationId: workspace.organizationId,
    payload,
    recordId,
    userId: workspace.userId,
  };
};

/** Inserts entries of one object's records as `workspace` made them; their ids, in order. */
const insertActivity = async (
  workspace: WorkspaceContext,
  objectId: string,
  entries: readonly NewActivity[],
): Promise<string[]> => {
  if (entries.length === 0) {
    return [];
  }
  const rows = entries.map((entry) => rowOf(workspace, objectId, entry));
  await db.insert(activity).values(rows);
  return rows.map((row) => row.id);
};

/**
 * Logs a committed write's entries (see the module comment): their ids, or none when the insert
 * failed or took longer than `RECORD_ACTIVITY_DEADLINE_MS`. Never rejects: the write stands.
 */
export const recordActivity = async (
  workspace: WorkspaceContext,
  object: { id: string; labelPlural: string },
  entries: readonly NewActivity[],
): Promise<string[]> => {
  try {
    return await withDeadline(
      insertActivity(workspace, object.id, entries),
      RECORD_ACTIVITY_DEADLINE_MS,
      { message: "Logging the activity took too long." },
    );
  } catch (error) {
    // `causeOf` names no values: the entries hold customer data.
    console.warn(
      `[activity] ${objectLogName(object)}: couldn't log ${entries.length} entries of a write`,
      causeOf(error),
    );
    return [];
  }
};

/** Logs a note on a record (whose existence the caller proved); a failure is an error. */
export const insertComment = async (
  workspace: WorkspaceContext,
  object: { id: string },
  recordId: string,
  message: string,
): Promise<RecordEvent> => {
  const [row] = await db
    .insert(activity)
    .values(rowOf(workspace, object.id, { body: { kind: "comment", message }, recordId }))
    .returning();
  if (!row) {
    throw new Error("The comment's insert returned no row.");
  }
  return toRecordEvent(row, { objectId: object.id, recordId });
};

/**
 * A record's timeline, newest first: from our database alone, so only the object's row is read
 * (`requireObjectRow`), not its source.
 */
export const listRecordEvents = async (
  workspace: WorkspaceContext,
  input: { limit: number; object: string; recordId: string },
) => {
  const object = await requireObjectRow(db, workspace.organizationId, input.object);
  const rows = await db
    .select()
    .from(activity)
    .where(
      and(
        eq(activity.organizationId, workspace.organizationId),
        eq(activity.objectId, object.id),
        eq(activity.recordId, input.recordId),
      ),
    )
    .orderBy(desc(activity.createdAt), desc(activity.id))
    .limit(input.limit);
  return {
    events: rows.map((row) =>
      toRecordEvent(row, { objectId: object.id, recordId: input.recordId }),
    ),
  };
};

/** The workspace's latest entries about records, newest first. */
export const recentActivity = async (
  workspace: WorkspaceContext,
): Promise<{ activity: ActivityEntry[] }> => {
  const rows = await db
    .select({
      actor: activity.actor,
      createdAt: activity.createdAt,
      id: activity.id,
      kind: activity.kind,
      objectId: crmObject.id,
      objectLabel: crmObject.labelSingular,
      recordId: activity.recordId,
    })
    .from(activity)
    .innerJoin(
      crmObject,
      and(
        eq(crmObject.organizationId, activity.organizationId),
        eq(crmObject.id, activity.objectId),
      ),
    )
    .where(and(eq(activity.organizationId, workspace.organizationId), isNotNull(activity.recordId)))
    .orderBy(desc(activity.createdAt), desc(activity.id))
    .limit(ACTIVITY_LIMIT);
  return {
    activity: rows.flatMap((row) => {
      const kind = recordActivityKindSchema.safeParse(row.kind);
      return row.recordId === null || !kind.success
        ? []
        : [
            {
              actorName: row.actor.name,
              createdAt: row.createdAt.toISOString(),
              id: row.id,
              kind: kind.data,
              objectId: row.objectId,
              objectLabel: row.objectLabel,
              recordId: row.recordId,
            },
          ];
    }),
  };
};

/** Whether an entry of a kind can be undone, and when not, why (what the person is told). */
export type Undoability = { reason: string; undoable: false } | { undoable: true };

/**
 * README "Undo first, approve what can't be undone": updates, view and layer changes are undone
 * from the log; creates aren't (delete the record or view instead), a delete keeps no copy of the
 * row, and a schema change was approved as irreversible.
 */
export const undoability = (kind: ActivityKind): Undoability => {
  switch (kind) {
    case "record_updated":
    case "layer_updated":
    case "view_updated":
    case "view_deleted": {
      return { undoable: true };
    }
    case "record_created": {
      return { reason: "A created record isn't undone: delete it instead.", undoable: false };
    }
    case "view_created": {
      return { reason: "A created view isn't undone: delete it instead.", undoable: false };
    }
    case "record_deleted": {
      return { reason: "A deleted record can't be brought back.", undoable: false };
    }
    case "comment": {
      return { reason: "A comment isn't a change to undo.", undoable: false };
    }
    case "schema_changed": {
      return { reason: "A schema change can't be undone.", undoable: false };
    }
    default: {
      const unknownKind: never = kind;
      return unknownKind;
    }
  }
};
