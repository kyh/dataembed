// A record write's entries are logged after its source committed, best effort: an entry may be
// missing, never a change. A config change is in our own database, so its entries share its
// transaction.
import { randomUUID } from "node:crypto";

import type {
  ConfigActivityBody,
  ImportActivityBody,
  LoggedActivityBody,
  RecordActivityBody,
} from "@repo/contract/activity/activity-schema";
import { db } from "@repo/db/drizzle-client";
import { activity } from "@repo/db/drizzle-schema";

import { withDeadline } from "../deadline";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { DbExecutor } from "./db-executor";
import { causeOf, objectLogName } from "./write-failures";

const RECORD_ACTIVITY_DEADLINE_MS = 3000;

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

const rowOf = (
  workspace: WorkspaceContext,
  { body, objectId, recordId, revertsId }: NewActivity,
): typeof activity.$inferInsert & { id: string } => {
  const { kind, ...payload } = body;
  return {
    actor: workspace.actor,
    agentSessionId: workspace.agentSession?.id ?? null,
    // Made here, not by the database, so an insert names its entries without RETURNING them.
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
 * The entries' ids, in order. Nothing is read back: a plugin's entries hold whole manifests, an
 * import's hundreds of rows. A second undo of one entry fails the unique `reverts_id`.
 */
export const insertActivity = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  entries: readonly NewActivity[],
): Promise<string[]> => {
  if (entries.length === 0) {
    return [];
  }
  const rows = entries.map((entry) => rowOf(workspace, entry));
  await executor.insert(activity).values(rows);
  return rows.map((row) => row.id);
};

/** For an entry shown as soon as it is written (a comment), read back whole. */
export const insertActivityRow = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  entry: NewActivity,
): Promise<ActivityRow> => {
  const [row] = await executor.insert(activity).values(rowOf(workspace, entry)).returning();
  if (!row) {
    throw new Error("The activity insert returned no row.");
  }
  return row;
};

export const logConfigActivity = (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  entries: readonly NewActivity<ConfigActivityBody>[],
) => insertActivity(executor, workspace, entries);

/** Never rejects: the write stands. */
export const recordActivity = async (
  workspace: WorkspaceContext,
  object: { id: string; labelPlural: string },
  entries: readonly NewObjectActivity[],
): Promise<string[]> => {
  try {
    return await withDeadline(
      insertActivity(
        db,
        workspace,
        entries.map((entry) => ({ ...entry, objectId: object.id })),
      ),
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
