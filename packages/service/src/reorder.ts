import type { ConfigActivityBody } from "@repo/contract/activity/activity-schema";
import type { SQLWrapper } from "@repo/db";
import { and, eq, inArray, sql } from "@repo/db";
import type { DbExecutor } from "@repo/db/drizzle-client";
import { fields, objects, views } from "@repo/db/drizzle-schema";

import { insertActivity } from "./activity/activity-log.ts";
import { badRequest, listChanged } from "./errors.ts";
import { changedAgainSince } from "./layer/config-changes.ts";
import type { ConfigWriter, WorkspaceContext } from "./workspace/workspace-context.ts";

interface Placed {
  id: string;
  position: number;
}

type OrderBody = Extract<ConfigActivityBody, { kind: "order_updated" }>;

export type Move = OrderBody["moves"][number];

interface Listing<T> {
  find: (ref: string) => T | null;
  /** Names a row named twice. */
  label: (row: T) => string;
  /** One of the rows, as "view of Deals". */
  noun: string;
  unknown: (ref: string) => string;
}

const positionCase = (column: SQLWrapper, moves: readonly Move[]) => {
  const cases = moves.map((move) => sql`WHEN ${move.id}::uuid THEN ${move.after}`);

  return sql`(CASE ${column} ${sql.join(cases, sql` `)} END)::integer`;
};

/** The moves that put every locked row where `refs` names it: none for a row already there. */
export const planReorder = <T extends Placed>(
  locked: readonly T[],
  refs: readonly string[],
  { find, label, noun, unknown }: Listing<T>,
) => {
  const seen = new Set<string>();

  const ordered = refs.map((ref) => {
    const row = find(ref);

    if (!row) {
      throw listChanged(unknown(ref));
    }

    if (seen.has(row.id)) {
      throw badRequest(`${label(row)} is given more than once.`);
    }

    seen.add(row.id);

    return row;
  });

  if (ordered.length !== locked.length) {
    throw listChanged(
      `Name every ${noun} in its new order: ${locked.length} of them, not ${ordered.length}.`,
    );
  }

  return ordered.flatMap<Move>((row, position) =>
    row.position === position ? [] : [{ after: position, before: row.position, id: row.id }],
  );
};

const ORDERED_TABLES = { fields, objects, views } as const;

interface Ordering {
  list: OrderBody["list"];
  /** The object whose fields or views these are; null for the objects. */
  objectId: string | null;
}

/** Writes the moves and logs them as one entry, so its undo puts the whole order back. */
export const writeOrder = async (
  executor: DbExecutor,
  workspace: ConfigWriter,
  { list, objectId }: Ordering,
  moves: readonly Move[],
  revertsActivityId?: string,
) => {
  if (moves.length === 0) {
    return [];
  }

  const table = ORDERED_TABLES[list];

  await executor
    .update(table)
    .set({ position: positionCase(table.id, moves) })
    .where(
      and(
        eq(table.workspaceId, workspace.workspaceId),
        inArray(
          table.id,
          moves.map((move) => move.id),
        ),
      ),
    );

  return await insertActivity(executor, workspace, [
    {
      body: { kind: "order_updated", list, moves: [...moves] },
      objectId,
      recordId: null,
      revertsActivityId,
    },
  ]);
};

/**
 * The moves that undo `moves`, all or none: every moved row must still be where the reorder put
 * it. Itself a reorder, so undoing an undo redoes it.
 */
export const undoneMoves = (locked: readonly Placed[], moves: readonly Move[], subject: string) => {
  const positions = new Map(locked.map((row) => [row.id, row.position]));

  if (moves.some((move) => positions.get(move.id) !== move.after)) {
    throw changedAgainSince(subject);
  }

  return moves.map<Move>((move) => ({ after: move.before, before: move.after, id: move.id }));
};

/** Undoes the reorder logged as `entryId`, given its list's rows, locked. */
export const undoOrder = async (
  executor: DbExecutor,
  workspace: WorkspaceContext,
  locked: readonly Placed[],
  { entryId, moves, ...ordering }: Ordering & { entryId: string; moves: readonly Move[] },
) =>
  await writeOrder(
    executor,
    workspace,
    ordering,
    undoneMoves(locked, moves, `The ${ordering.list}' order`),
    entryId,
  );
