/**
 * Writing the workspace's activity (`activity`, `@repo/contract/activity`). A record write's
 * entries are logged after its source committed, best effort (`recordActivity`): the change stands
 * whether or not its entry was written, so an entry may be missing, never a change. A config
 * change (a view, a layer) lives in our own database, so its entry is written in the change's own
 * transaction (`insertActivity`): the two stand or fall together. Reading and undoing entries is
 * `./activity`'s.
 */
import { randomUUID } from "node:crypto";

import type {
  ActivityBody,
  ConfigActivityBody,
  ImportActivityBody,
  RecordActivityBody,
} from "@repo/contract/activity/activity-schema";
import { db } from "@repo/db/drizzle-client";
import { activity } from "@repo/db/drizzle-schema";

import { withDeadline } from "../deadline";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { DbExecutor } from "./db-executor";
import { causeOf, objectLogName } from "./write-failures";

/** How long logging a write's activity may take before the write returns without it. */
const RECORD_ACTIVITY_DEADLINE_MS = 3000;

/** One entry to log: what happened (`body`), about what, and the entry it undoes, if it does. */
export interface NewActivity<TBody extends ActivityBody = ActivityBody> {
  body: TBody;
  objectId: string | null;
  recordId: string | null;
  revertsId?: string;
}

/** An entry about one record of an object the write opened. */
export type NewRecordActivity = Omit<NewActivity<RecordActivityBody>, "objectId"> & {
  recordId: string;
};

/** An entry about records of an object the write opened: one of them, or an import's batch. */
export type NewObjectActivity =
  | NewRecordActivity
  | Omit<NewActivity<ImportActivityBody>, "objectId">;

export type ActivityRow = typeof activity.$inferSelect;

const rowOf = (
  workspace: WorkspaceContext,
  { body, objectId, recordId, revertsId }: NewActivity,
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
    revertsId: revertsId ?? null,
    userId: workspace.userId,
  };
};

/**
 * Inserts entries as `workspace` made them, inside `executor` (a config change's transaction);
 * their rows, in order. A second undo of one entry fails the unique `reverts_id`.
 */
export const insertActivity = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  entries: readonly NewActivity[],
): Promise<ActivityRow[]> => {
  if (entries.length === 0) {
    return [];
  }
  const rows = entries.map((entry) => rowOf(workspace, entry));
  const inserted = await executor.insert(activity).values(rows).returning();
  const byId = new Map(inserted.map((row) => [row.id, row]));
  return rows.flatMap(({ id }) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
};

/** A config change's entries, logged inside its transaction (`insertActivity`); their ids. */
export const logConfigActivity = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  entries: readonly NewActivity<ConfigActivityBody>[],
) => {
  const rows = await insertActivity(executor, workspace, entries);
  return rows.map((row) => row.id);
};

/**
 * Logs a committed record write's entries (see the module comment): their ids, or none when the
 * insert failed or took longer than `RECORD_ACTIVITY_DEADLINE_MS`. Never rejects: the write
 * stands.
 */
export const recordActivity = async (
  workspace: WorkspaceContext,
  object: { id: string; labelPlural: string },
  entries: readonly NewObjectActivity[],
): Promise<string[]> => {
  try {
    const rows = await withDeadline(
      insertActivity(
        db,
        workspace,
        entries.map((entry) => ({ ...entry, objectId: object.id })),
      ),
      RECORD_ACTIVITY_DEADLINE_MS,
      { message: "Logging the activity took too long." },
    );
    return rows.map((row) => row.id);
  } catch (error) {
    // `causeOf` names no values: the entries hold customer data.
    console.warn(
      `[activity] ${objectLogName(object)}: couldn't log ${entries.length} entries of a write`,
      causeOf(error),
    );
    return [];
  }
};
