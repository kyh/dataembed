"use client";

import type { Field } from "@repo/contract/field/field-schema";
import type { DataObject, RecordNouns } from "@repo/contract/object/object-schema";
import { recordsChanged } from "@repo/contract/object/object-schema";
import type { DataRecord } from "@repo/contract/record/record-schema";
import { useHost } from "@repo/plugin-sdk/app";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { useCallback } from "react";

import type { BoardColumn } from "./columns.ts";
import type { CardMoved, ColumnPages, WrittenValues } from "./move.ts";
import { groupValueOf, hasCard, moveCardInPages, undoCardMove, withStoredCard } from "./move.ts";

export interface LoadedColumn {
  column: BoardColumn;
  key: QueryKey;
}

interface MoveInFlight {
  undo: { from: QueryKey; moved: CardMoved; to: QueryKey } | null;
}

export interface BoardWriteTargets {
  columns: readonly LoadedColumn[];
  groupBy: Pick<Field, "id">;
  object: Pick<DataObject, "id">;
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
 * invalidation reads none again unless an overlapping write failed (or a column was still on its
 * first load, which the host reads again).
 */
export const useMoveCard = ({
  columns,
  compare,
  groupBy,
  object,
  onMoved,
}: BoardWriteTargets & {
  compare: ((a: DataRecord, b: DataRecord) => number) | null;
  object: RecordNouns;
  /** Runs once the move is in the cache (focus follows a Move to). */
  onMoved: (recordId: string, shown: boolean) => void;
}) => {
  const { offerUndo, orpc, slug } = useHost();
  const queryClient = useQueryClient();
  const pagesOf = (key: QueryKey) => queryClient.getQueryData<ColumnPages>(key);

  const holding = (recordId: string) =>
    columns.find((loaded) => hasCard(pagesOf(loaded.key), recordId));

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
      onMutate: async ({ records: [moving] }) => {
        if (!moving) {
          return { undo: null };
        }

        const { recordId, values } = moving;
        const source = holding(recordId);
        const target = columnWith(columns, values, groupBy.id);
        const touched = [source, target].flatMap((loaded) => (loaded ? [loaded.key] : []));
        await Promise.all(
          touched.flatMap((queryKey) =>
            pagesOf(queryKey) === undefined ? [] : [queryClient.cancelQueries({ queryKey })],
          ),
        );
        const from = source ? pagesOf(source.key) : undefined;

        const row = from?.pages
          .flatMap((page) => page.records)
          .find((card) => card.id === recordId);

        if (!row || !source || !target || source === target) {
          onMoved(recordId, false);

          return { undo: null };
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
        };
      },
      onSuccess: ({ activityIds, records: [record] }, { records: [moving] }) => {
        const target = moving && columnWith(columns, moving.values, groupBy.id);

        if (target && record) {
          queryClient.setQueryData<ColumnPages>(target.key, (data) => withStoredCard(data, record));
        }

        offerUndo(recordsChanged(object, 1, "updated"), activityIds);
      },
    }),
  );

  return useCallback(
    async (recordId: string, column: BoardColumn) => {
      await mutateAsync({
        object: object.id,
        records: [{ recordId, values: { [groupBy.id]: column.value } }],
        workspace: slug,
      }).catch(() => null);
    },
    [groupBy.id, mutateAsync, object.id, slug],
  );
};
