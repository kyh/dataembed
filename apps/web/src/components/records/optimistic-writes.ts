import { useMemo } from "react";
import { hashKey, useMutationState } from "@tanstack/react-query";
import type { DataTag, InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query";
import { z } from "zod";

import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { recordValuesInput } from "@repo/contract/crm/value-schema";
import type { RecordPage, ReferenceLabels } from "@repo/contract/record/record-schema";
import { orpc } from "@/orpc/client";

type Values = Readonly<Record<string, JsonValue>>;

/** By record id, what the saves still pending show on it: a later save's value over an earlier's. */
export type PendingValues = ReadonlyMap<string, Values>;

/** How a read holds records: every row it shows, rewritten by `map`. */
export type RowsIn<TData> = (data: TData, map: (row: RecordRow) => RecordRow) => TData;

/** `records.list`, a page at a time: the grid's rows. */
export const listRows: RowsIn<InfiniteData<RecordPage, string | undefined>> = (data, map) => ({
  ...data,
  pages: data.pages.map((page) => ({ ...page, rows: page.rows.map(map) })),
});

/** `records.get`: the one record a record page or a peek shows. */
export const recordRow: RowsIn<{ record: RecordRow; referenceLabels: ReferenceLabels }> = (
  data,
  map,
) => ({ ...data, record: map(data.record) });

const SAVES = new Set(
  [orpc.records.update.mutationKey(), orpc.records.updateMany.mutationKey()].map(hashKey),
);

const savedValues = { recordId: z.string(), values: recordValuesInput.catch({}) };

const pendingSave = z.union([
  z.object({
    object: z.string(),
    updates: z.array(z.object(savedValues)),
    workspace: z.string(),
  }),
  z
    .object({ ...savedValues, object: z.string(), workspace: z.string() })
    .transform(({ object, recordId, values, workspace }) => ({
      object,
      updates: [{ recordId, values }],
      workspace,
    })),
]);

interface SaveScope {
  object: string;
  workspace: string;
}

const pendingValuesOf = (saves: readonly unknown[], scope: SaveScope) => {
  const pending = new Map<string, Values>();

  for (const variables of saves) {
    const save = pendingSave.safeParse(variables);

    if (
      save.success &&
      save.data.object === scope.object &&
      save.data.workspace === scope.workspace
    ) {
      for (const { recordId, values } of save.data.updates) {
        pending.set(recordId, { ...pending.get(recordId), ...values });
      }
    }
  }

  return pending satisfies PendingValues;
};

/**
 * What pending `records.update` and `records.updateMany` calls on one object's records show, read
 * from TanStack Query's own mutation state: a save shows from the moment it starts until it
 * settles (its reads landed, or it failed), so there is nothing to take back. The grid, the record
 * page and a peek share it. Values that don't parse show nothing: the server refuses them.
 */
export const usePendingValues = ({ object, workspace }: SaveScope) => {
  const saves = useMutationState({
    filters: {
      predicate: (mutation) => SAVES.has(hashKey(mutation.options.mutationKey ?? [])),
      status: "pending",
    },
    select: (mutation) => mutation.state.variables,
  });

  return useMemo(() => pendingValuesOf(saves, { object, workspace }), [object, saves, workspace]);
};

/** The row as a person sees it: its read's values, under what pending saves show on it. */
export const withPendingValues = (row: RecordRow, pending: PendingValues) => {
  const shown = pending.get(row.id);

  return shown === undefined ? row : { ...row, values: { ...row.values, ...shown } };
};

/**
 * Puts a save's stored records into a read that holds them, so a row keeps its new value between
 * its save settling and the read landing again (a read in `meta.updated` is only marked stale,
 * and a save overlapping another reads nothing again until the last one settles). A record the
 * read doesn't hold, or a read not loaded, changes nothing.
 */
export const storeRecords = <TData, TError>(
  queryClient: QueryClient,
  queryKey: DataTag<QueryKey, TData, TError>,
  rowsIn: RowsIn<TData>,
  records: readonly RecordRow[],
) => {
  const byId = new Map(records.map((record) => [record.id, record] as const));
  queryClient.setQueryData<TData>(queryKey, (data) =>
    data === undefined ? data : rowsIn(data, (row) => byId.get(row.id) ?? row),
  );
};
