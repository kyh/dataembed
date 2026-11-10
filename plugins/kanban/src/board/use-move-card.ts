"use client";

import { useCallback } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { useHost } from "@repo/plugin-sdk/app";

import type { BoardColumn } from "./columns";
import type { CardMoved, ColumnPages, WrittenValues } from "./move";
import { groupValueOf, hasCard, moveCardInPages, undoCardMove, withStoredCard } from "./move";

export interface LoadedColumn {
  column: BoardColumn;
  key: QueryKey;
}

interface MoveInFlight {
  undo: { from: QueryKey; moved: CardMoved; to: QueryKey } | null;
  /** The touched columns that had no data: any read of them may be from before the write. */
  unread: readonly QueryKey[];
}

// A read while a move is in flight would drop it from the columns it wrote, so reads wait for the
// last move to settle.
const createMoveBatch = () => {
  let inFlight = 0;
  let toRead: QueryKey[] = [];
  return {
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

// One batch per query client, spanning its boards: a read matches by key prefix, so one board's
// read also reaches the other boards of its object.
const moveBatches = new WeakMap<QueryClient, ReturnType<typeof createMoveBatch>>();

const moveBatchOf = (queryClient: QueryClient) => {
  const batch = moveBatches.get(queryClient) ?? createMoveBatch();
  moveBatches.set(queryClient, batch);
  return batch;
};

export interface BoardWriteTargets {
  columns: readonly LoadedColumn[];
  groupBy: Pick<Attribute, "id">;
  object: Pick<CrmObject, "id">;
}

export const columnWith = (
  columns: readonly LoadedColumn[],
  values: WrittenValues,
  groupById: string,
) => {
  const value = groupValueOf(values, groupById);
  return columns.find((loaded) => loaded.column.value === value);
};

/**
 * Every loaded column is in `meta.updated`: a move changes only the two it wrote, so its
 * invalidation reads none again unless an overlapping write failed.
 */
export const useMoveCard = ({
  columns,
  compare,
  groupBy,
  object,
  onMoved,
}: BoardWriteTargets & {
  compare: ((a: RecordRow, b: RecordRow) => number) | null;
  /** Runs once the move is in the cache (focus follows a Move to). */
  onMoved: (recordId: string, shown: boolean) => void;
}) => {
  const { orpc, slug } = useHost();
  const queryClient = useQueryClient();
  const moves = moveBatchOf(queryClient);
  const pagesOf = (key: QueryKey) => queryClient.getQueryData<ColumnPages>(key);
  const holding = (recordId: string) =>
    columns.find((loaded) => hasCard(pagesOf(loaded.key), recordId));

  // A first load still running is cancelled first: a refetch would join it, and it may predate the
  // write.
  const readAgain = async (keys: readonly QueryKey[]) => {
    await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({ queryKey })));
    await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  };

  const { mutateAsync } = useMutation(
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

  /** Settles once the server has answered, and never rejects. */
  return useCallback(
    async (recordId: string, column: BoardColumn): Promise<void> => {
      try {
        await mutateAsync({
          object: object.id,
          recordId,
          values: { [groupBy.id]: column.value },
          workspace: slug,
        });
      } catch {
        // A failed move is answered by the host's error toast and onError's undo.
      }
    },
    [groupBy.id, mutateAsync, object.id, slug],
  );
};
