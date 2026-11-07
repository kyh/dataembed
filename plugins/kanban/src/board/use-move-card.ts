"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";

import type { Attribute } from "@repo/contract/crm/attribute-schema";
import type { RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { readBackRow } from "@repo/contract/record/record-schema";
import { useHost } from "@repo/plugin-sdk/app";

import type { BoardColumn } from "./columns";
import type { ColumnPages, WrittenValues } from "./move";
import { groupValueOf, moveCardInPages, withReadBack } from "./move";

/** A column the board shows, with the key its records are cached under. */
export interface LoadedColumn {
  column: BoardColumn;
  key: QueryKey;
}

/** What a move changed, to put back if it fails. */
type MoveSnapshot = readonly { data: ColumnPages | undefined; key: QueryKey }[];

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
 * sorted place (`moveCardInPages`); a failure puts both back, and the answer replaces the card
 * with the record as stored. Every loaded column is in `meta.updated`: a move changes only the
 * two it wrote, so the record write's effects refetch none of them.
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
  /** Called once a move is in the cache (the board drops what it showed while dragging). */
  onMoved: () => void;
}) => {
  const { orpc } = useHost();
  const queryClient = useQueryClient();
  const holding = (recordId: string) =>
    columns.find((loaded) =>
      queryClient
        .getQueryData<ColumnPages>(loaded.key)
        ?.pages.some((page) => page.rows.some((row) => row.id === recordId)),
    );

  const mutation = useMutation(
    orpc.records.update.mutationOptions<MoveSnapshot>({
      meta: { updated: columns.map((loaded) => loaded.key) },
      onError: (_failure, _input, snapshot) => {
        for (const { data, key } of snapshot ?? []) {
          queryClient.setQueryData(key, data);
        }
      },
      onMutate: async ({ recordId, values }) => {
        const source = holding(recordId);
        const target = columnWith(columns, values, groupBy.id);
        const touched = [source, target].filter((loaded) => loaded !== undefined);
        await Promise.all(touched.map(({ key }) => queryClient.cancelQueries({ queryKey: key })));
        const snapshot = touched.map(({ key }) => ({
          data: queryClient.getQueryData<ColumnPages>(key),
          key,
        }));
        const from = source ? queryClient.getQueryData<ColumnPages>(source.key) : undefined;
        const row = from?.pages.flatMap((page) => page.rows).find((card) => card.id === recordId);
        if (row && source && target && source !== target) {
          const moved = moveCardInPages({
            compare,
            from,
            row: {
              ...row,
              values: { ...row.values, [groupBy.id]: groupValueOf(values, groupBy.id) },
            },
            to: queryClient.getQueryData<ColumnPages>(target.key),
          });
          queryClient.setQueryData(source.key, moved.from);
          queryClient.setQueryData(target.key, moved.to);
        }
        onMoved();
        return snapshot;
      },
      onSuccess: ({ record }, { values }) => {
        const target = columnWith(columns, values, groupBy.id);
        if (target) {
          queryClient.setQueryData<ColumnPages>(target.key, (data) =>
            withReadBack(data, readBackRow(record)),
          );
        }
      },
    }),
  );

  return (recordId: string, column: BoardColumn) =>
    mutation.mutate({ object: object.id, recordId, values: { [groupBy.id]: column.value } });
};
