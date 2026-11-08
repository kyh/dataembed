"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { useHost } from "@repo/plugin-sdk/app";

import type { BoardColumn } from "./columns";
import type { CardMoved, ColumnPages, WrittenValues } from "./move";
import { groupValueOf, hasCard, moveCardInPages, undoCardMove, withStoredCard } from "./move";

/** A column the board shows, with the key its records are cached under. */
export interface LoadedColumn {
  column: BoardColumn;
  key: QueryKey;
}

/** What one move did, for when it settles. */
interface MoveInFlight {
  /** What to undo if it fails; null when it changed nothing in the cache. */
  undo: { from: QueryKey; moved: CardMoved; to: QueryKey } | null;
  /** The touched columns that had no data: any read of them may be from before the write. */
  unread: readonly QueryKey[];
}

/**
 * The moves in flight, and what they leave to read again once the last settles: a read while one
 * is in flight would drop it from the columns it wrote to.
 */
const createMoveBatch = () => {
  let inFlight = 0;
  let toRead: QueryKey[] = [];
  return {
    /** A move settled, leaving `keys` to read: returns all that are left once it was the last. */
    settled: (keys: readonly QueryKey[]) => {
      inFlight -= 1;
      toRead.push(...keys);
      if (inFlight > 0) {
        return [];
      }
      const left = toRead;
      toRead = [];
      return left;
    },
    started: () => {
      inFlight += 1;
    },
  };
};

/**
 * One batch per query client, spanning its boards: a read matches by key prefix, so a plain board's
 * read also reaches the sorted, filtered or wider boards of its object.
 */
const moveBatches = new WeakMap<QueryClient, ReturnType<typeof createMoveBatch>>();

const moveBatchOf = (queryClient: QueryClient) => {
  const batch = moveBatches.get(queryClient) ?? createMoveBatch();
  moveBatches.set(queryClient, batch);
  return batch;
};

export interface BoardWriteTargets {
  /** Every column the board shows: all of them are in `meta.updated`. */
  columns: readonly LoadedColumn[];
  groupBy: Pick<Attribute, "id">;
  object: Pick<CrmObject, "id">;
}

/** The column whose option a write set (`groupValueOf`). */
export const columnWith = (
  columns: readonly LoadedColumn[],
  values: WrittenValues,
  groupById: string,
) => {
  const value = groupValueOf(values, groupById);
  return columns.find((loaded) => loaded.column.value === value);
};

/**
 * Moving a card to another column: its group-by field set to the column's option (none clears
 * it). Before the server answers, the card leaves its column and lands in the other at its
 * sorted place (`moveCardInPages`), and the answer replaces it with the record as stored. Moves
 * overlap, so a failure undoes its own card alone (`undoCardMove`). Every loaded column is in
 * `meta.updated`: a move changes only the two it wrote, so the record write's invalidation reads
 * none of them again, unless one of the overlapping writes failed: then the host reads every
 * column again once the last answers. The board itself reads only a column whose first load may
 * predate a move that saved, once the last move settles (`createMoveBatch`).
 */
export const useMoveCard = ({
  columns,
  compare,
  groupBy,
  object,
  onMoved,
}: BoardWriteTargets & {
  /** How the columns' cards sort; null: a card lands first. */
  compare: ((a: RecordRow, b: RecordRow) => number) | null;
  /**
   * Called once a move is in the cache (the board drops what it showed while dragging), `shown`
   * when the target column shows the card.
   */
  onMoved: (recordId: string, shown: boolean) => void;
}) => {
  const { orpc, slug } = useHost();
  const queryClient = useQueryClient();
  const moves = moveBatchOf(queryClient);
  const pagesOf = (key: QueryKey) => queryClient.getQueryData<ColumnPages>(key);
  const holding = (recordId: string) =>
    columns.find((loaded) => hasCard(pagesOf(loaded.key), recordId));

  /**
   * Reads columns from the server again. A first load still running goes first: a refetch would
   * join it, and it may be from before the write.
   */
  const readAgain = async (keys: readonly QueryKey[]) => {
    await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({ queryKey })));
    await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  };

  const mutation = useMutation(
    orpc.records.update.mutationOptions<MoveInFlight>({
      meta: { updated: columns.map((loaded) => loaded.key) },
      onError: (_failure, _input, move) => {
        if (move?.undo) {
          const { from, moved, to } = move.undo;
          const undone = undoCardMove({ from: pagesOf(from), to: pagesOf(to) }, moved);
          queryClient.setQueryData(from, undone.from);
          queryClient.setQueryData(to, undone.to);
        }
      },
      onMutate: async ({ recordId, values }) => {
        moves.started();
        const source = holding(recordId);
        const target = columnWith(columns, values, groupBy.id);
        const touched = [source, target].flatMap((loaded) => (loaded ? [loaded.key] : []));
        const unread = touched.filter((key) => pagesOf(key) === undefined);
        // A first load cancelled here would never start again: only a read of what shows goes.
        await Promise.all(
          touched
            .filter((key) => !unread.includes(key))
            .map((queryKey) => queryClient.cancelQueries({ queryKey })),
        );
        const from = source ? pagesOf(source.key) : undefined;
        const row = from?.pages.flatMap((page) => page.rows).find((card) => card.id === recordId);
        if (!row || !source || !target || source === target) {
          onMoved(recordId, false);
          return { undo: null, unread };
        }
        const moved = moveCardInPages({
          compare,
          from,
          row: {
            ...row,
            values: { ...row.values, [groupBy.id]: groupValueOf(values, groupBy.id) },
          },
          to: pagesOf(target.key),
        });
        queryClient.setQueryData(source.key, moved.from);
        queryClient.setQueryData(target.key, moved.to);
        onMoved(recordId, hasCard(moved.to, recordId));
        return {
          undo: moved.undo && { from: source.key, moved: moved.undo, to: target.key },
          unread,
        };
      },
      // A move that failed wrote nothing a first load could predate.
      onSettled: (_answer, failure, _input, move) =>
        readAgain(moves.settled(failure === null ? (move?.unread ?? []) : [])),
      onSuccess: ({ record }, { values }) => {
        const target = columnWith(columns, values, groupBy.id);
        if (target) {
          queryClient.setQueryData<ColumnPages>(target.key, (data) => withStoredCard(data, record));
        }
      },
    }),
  );

  return (recordId: string, column: BoardColumn) =>
    mutation.mutate({
      object: object.id,
      recordId,
      values: { [groupBy.id]: column.value },
      workspace: slug,
    });
};
