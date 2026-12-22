import type {
  DataRecord,
  ListRecordsInput,
  RecordPage,
  ReferenceLabels,
} from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import { recordValuesInput } from "@repo/contract/value/value-schema";
import { useMutationState } from "@tanstack/react-query";
import type {
  DataTag,
  InfiniteData,
  MutationFilters,
  QueryClient,
  QueryKey,
} from "@tanstack/react-query";
import { useMemo } from "react";
import { z } from "zod";

import type { PluginHost } from "./app.ts";
import type { ViewQuery } from "./contributions/view-types.ts";

type RecordsApi = PluginHost["orpc"];

/** Cursor, selection and cache key for any view, including a single group of a board. */
export const recordListOptions = (
  orpc: RecordsApi,
  {
    sorts,
    ...selection
  }: ViewQuery &
    Pick<ListRecordsInput, "object" | "dateRange" | "group" | "fields" | "limit"> & {
      workspace: string;
    },
) =>
  orpc.records.list.infiniteOptions({
    getNextPageParam: (last: RecordPage) => last.nextCursor ?? undefined,
    initialPageParam: undefined,
    input: (cursor: string | undefined) => ({ ...selection, sorts: [...sorts], cursor }),
  });

type Values = Readonly<Record<string, JsonValue>>;

/** By record id, what the saves still pending show on it: a later save's value over an earlier's. */
export type PendingValues = ReadonlyMap<string, Values>;

/** How a read holds records: every record it shows, rewritten by `map`. */
export type RecordsIn<TData> = (data: TData, map: (record: DataRecord) => DataRecord) => TData;

/** `records.list`, a page at a time: the grid's records. */
export const inRecordPages: RecordsIn<InfiniteData<RecordPage, string | undefined>> = (
  data,
  map,
) => ({
  ...data,
  pages: data.pages.map((page) => ({ ...page, records: page.records.map(map) })),
});

/** `records.get`: the one record a record page or the record sheet shows. */
export const inOneRecord: RecordsIn<{ record: DataRecord; referenceLabels: ReferenceLabels }> = (
  data,
  map,
) => ({ ...data, record: map(data.record) });

const pendingSave = z.object({
  object: z.string(),
  records: z.array(z.object({ recordId: z.string(), values: recordValuesInput.catch({}) })),
  workspace: z.string(),
});

export interface SaveScope {
  object: string;
  workspace: string;
}

/** The `records.update` calls still pending: what `pendingValuesOf` reads. */
export const pendingSaves = (orpc: RecordsApi) =>
  ({
    mutationKey: orpc.records.update.mutationKey(),
    status: "pending",
  }) satisfies MutationFilters;

/** What `saves` (pending `records.update` inputs) show on the scope's records. */
export const pendingValuesOf = (saves: readonly unknown[], scope: SaveScope) => {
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
 * page and the record sheet share it. Values that don't parse show nothing: the server refuses them.
 */
export const usePendingValues = (orpc: RecordsApi, { object, workspace }: SaveScope) => {
  const saves = useMutationState({
    filters: pendingSaves(orpc),
    select: (mutation) => mutation.state.variables,
  });

  return useMemo(() => pendingValuesOf(saves, { object, workspace }), [object, saves, workspace]);
};

/** The record as a person sees it: its read's values, under what pending saves show on it. */
export const withPendingValues = (record: DataRecord, pending: PendingValues) => {
  const shown = pending.get(record.id);

  return shown === undefined ? record : { ...record, values: { ...record.values, ...shown } };
};

/**
 * Puts a save's stored records into a read that holds them, so a record keeps its new value between
 * its save settling and the read landing again (a read in `meta.updated` is only marked stale,
 * and a save overlapping another reads nothing again until the last one settles). A record the
 * read doesn't hold, or a read not loaded, changes nothing.
 */
export const storeRecords = <TData, TError>(
  queryClient: QueryClient,
  queryKey: DataTag<QueryKey, TData, TError>,
  recordsIn: RecordsIn<TData>,
  records: readonly DataRecord[],
) => {
  const byId = new Map(records.map((record) => [record.id, record] as const));
  queryClient.setQueryData<TData>(queryKey, (data) =>
    data === undefined ? data : recordsIn(data, (record) => byId.get(record.id) ?? record),
  );
};
