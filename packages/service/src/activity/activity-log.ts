import { randomUUID } from "node:crypto";

import type {
  ImportActivityBody,
  LoggedActivityBody,
  RecordActivityBody,
} from "@repo/contract/activity/activity-schema";
import type { Actor } from "@repo/contract/crm/value-schema";
import { db } from "@repo/db/drizzle-client";
import { activity } from "@repo/db/drizzle-schema";
import pTimeout from "p-timeout";

import type { ActingContext, WorkspaceContext } from "../workspace/workspace-context";
import type { DbExecutor } from "../crm/db-executor";
import type { LoggedRecordChange } from "../automation/automation-runs";
import { automateAfterWrite } from "../automation/automation-runs";
import { causeOf, objectLogName } from "../crm/write-failures";

const BEST_EFFORT_DEADLINE_MS = 3000;

export interface NewActivity<TBody extends LoggedActivityBody = LoggedActivityBody> {
  body: TBody;
  objectId: string | null;
  recordId: string | null;
  revertsId?: string;
}

export type NewRecordActivity = Omit<NewActivity<RecordActivityBody>, "objectId"> & {
  recordId: string;
};

export type NewObjectActivity =
  | NewRecordActivity
  | Omit<NewActivity<ImportActivityBody>, "objectId">;

export type ActivityRow = typeof activity.$inferSelect;

/** Who an entry is by: what a write's context says of it, kept for one that lands later. */
export interface ActivityStamp {
  actor: Actor;
  agentSessionId: string | null;
  organizationId: string;
  userId: string | null;
}

export const stampOf = (workspace: ActingContext) =>
  ({
    actor: workspace.actor,
    agentSessionId: workspace.agentSession?.id ?? null,
    organizationId: workspace.organizationId,
    userId: workspace.userId,
  }) satisfies ActivityStamp;

const rowOf: (
  stamp: ActivityStamp,
  arg1: NewActivity,
) => typeof activity.$inferInsert & { id: string } = (
  stamp: ActivityStamp,
  { body, objectId, recordId, revertsId }: NewActivity,
) => {
  const { kind, ...payload } = body;

  return {
    ...stamp,
    id: randomUUID(),
    kind,
    objectId,
    payload,
    recordId,
    revertsId: revertsId ?? null,
  };
};

/**
 * The entries' ids, in order. Nothing is read back: a plugin's entries hold whole manifests, an
 * import's hundreds of rows. A second undo of one entry fails the unique `reverts_id`.
 */
export const insertActivity: (
  executor: DbExecutor,
  workspace: ActingContext,
  entries: readonly NewActivity[],
) => Promise<string[]> = async (
  executor: DbExecutor,
  workspace: ActingContext,
  entries: readonly NewActivity[],
) => {
  if (entries.length === 0) {
    return [];
  }

  const rows = entries.map((entry) => rowOf(stampOf(workspace), entry));
  await executor.insert(activity).values(rows);

  return rows.map((row) => row.id);
};

/** For an entry shown as soon as it is written (a comment), read back whole. */
export const insertActivityRow: (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  entry: NewActivity,
) => Promise<ActivityRow> = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  entry: NewActivity,
) => {
  const [row] = await executor
    .insert(activity)
    .values(rowOf(stampOf(workspace), entry))
    .returning();

  if (!row) {
    throw new Error("The activity insert returned no row.");
  }

  return row;
};

/** Never rejects: the change stands. `what` names it in the warning. */
export const logBestEffort: (
  workspace: ActingContext,
  entries: readonly NewActivity[],
  what: string,
) => Promise<string[]> = async (
  workspace: ActingContext,
  entries: readonly NewActivity[],
  what: string,
) => {
  try {
    return await pTimeout(insertActivity(db, workspace, entries), {
      message: "Logging the activity took too long.",
      milliseconds: BEST_EFFORT_DEADLINE_MS,
    });
  } catch (error) {
    console.warn(`[activity] couldn't log ${entries.length} entries of ${what}`, causeOf(error));

    return [];
  }
};

/** `logBestEffort` for a change that lands after its call returned: a bridge's table copy. */
export const logStampedBestEffort = async (
  stamp: ActivityStamp,
  entries: readonly NewActivity[],
  what: string,
) => {
  try {
    await pTimeout(db.insert(activity).values(entries.map((entry) => rowOf(stamp, entry))), {
      message: "Logging the activity took too long.",
      milliseconds: BEST_EFFORT_DEADLINE_MS,
    });
  } catch (error) {
    console.warn(`[activity] couldn't log ${entries.length} entries of ${what}`, causeOf(error));
  }
};

const recordChangesOf = (entries: readonly NewObjectActivity[]) =>
  entries.flatMap((entry) =>
    entry.body.kind === "records_imported" || entry.recordId === null
      ? []
      : [{ body: entry.body, recordId: entry.recordId }],
  );

/**
 * Then wakes the automations that watch the object, with `unlogged` changes too (an import's
 * inserts, which log as one summary): one hand-off, so one write is one run. A write never waits
 * for them.
 */
export const recordActivity = async (
  workspace: ActingContext,
  object: { id: string; labelPlural: string },
  entries: readonly NewObjectActivity[],
  unlogged: readonly LoggedRecordChange[] = [],
) => {
  const ids = await logBestEffort(
    workspace,
    entries.map((entry) => ({ ...entry, objectId: object.id })),
    `a write to ${objectLogName(object)}`,
  );

  automateAfterWrite(workspace, object.id, [...recordChangesOf(entries), ...unlogged]);

  return ids;
};
