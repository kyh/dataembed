import { useMemo } from "react";
import { useMutationState } from "@tanstack/react-query";
import type { DataTag, InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query";
import { z } from "zod";

import type { JsonValue } from "@repo/contract/value/value-schema";
import { recordValuesInput } from "@repo/contract/value/value-schema";
import type { CrmRecord, RecordPage, ReferenceLabels } from "@repo/contract/record/record-schema";
import { orpc } from "@/orpc/client";

type Values = Readonly<Record<string, JsonValue>>;

/** By record id, what the saves still pending show on it: a later save's value over an earlier's. */
export type PendingValues = ReadonlyMap<string, Values>;

/** How a read holds records: every row it shows, rewritten by `map`. */
export type RowsIn<TData> = (data: TData, map: (row: CrmRecord) => CrmRecord) => TData;

/** `records.list`, a page at a time: the grid's rows. */
export const listRows: RowsIn<InfiniteData<RecordPage, string | undefined>> = (data, map) => ({
  ...data,
  pages: data.pages.map((page) => ({ ...page, records: page.records.map(map) })),
});

/** `records.get`: the one record a record page or a peek shows. */
export const recordRow: RowsIn<{ record: CrmRecord; referenceLabels: ReferenceLabels }> = (
  data,
  map,
) => ({ ...data, record: map(data.record) });

const pendingSave = z.object({
  object: z.string(),
  records: z.array(z.object({ recordId: z.string(), values: recordValuesInput.catch({}) })),
  workspace: z.string(),
});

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
      for (const { recordId, values } of save.data.records) {
        pending.set(recordId, { ...pending.get(recordId), ...values });
      }
    }
  }

  return pending satisfies PendingValues;
};

/**
 * What pending `records.update` calls on one object's records show, read
 * from TanStack Query's own mutation state: a save shows from the moment it starts until it
 * settles (its reads landed, or it failed), so there is nothing to take back. The grid, the record
 * page and a peek share it. Values that don't parse show nothing: the server refuses them.
 */
export const usePendingValues = ({ object, workspace }: SaveScope) => {
  const saves = useMutationState({
    filters: { mutationKey: orpc.records.update.mutationKey(), status: "pending" },
    select: (mutation) => mutation.state.variables,
  });

  return useMemo(() => pendingValuesOf(saves, { object, workspace }), [object, saves, workspace]);
};

/** The row as a person sees it: its read's values, under what pending saves show on it. */
export const withPendingValues = (row: CrmRecord, pending: PendingValues) => {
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
  records: readonly CrmRecord[],
) => {
  const byId = new Map(records.map((record) => [record.id, record] as const));
  queryClient.setQueryData<TData>(queryKey, (data) =>
    data === undefined ? data : rowsIn(data, (row) => byId.get(row.id) ?? row),
  );
};
