"use client";

import { useMemo } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type { InfiniteData, QueryClient, QueryKey } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { recordValuesInput } from "@repo/contract/crm/value-schema";
import type {
  RecordPage,
  ReferenceLabels,
  WriteWarning,
} from "@repo/contract/record/record-schema";
import { isOutcomeUnknown, showWriteError, showWriteWarning } from "@/lib/show-error";
import { client, orpc } from "@/orpc/react";

import type { NewRowsAt } from "./written-records";
import { createdRow, withCreatedRows, withWrittenRecords } from "./written-records";

const PAGE_SIZE = 100;

type ListData = InfiniteData<RecordPage, string | undefined>;

export interface RecordListParams {
  filter: FilterGroup;
  /** Object id. */
  object: string;
  search: string;
  sorts: SortItem[];
}

export interface RecordUpdate {
  recordId: string;
  values: Record<string, JsonValue>;
}

/** New records of the list's object, and where their rows show (`NewRowsAt`). */
interface RecordCreate {
  at: NewRowsAt;
  records: { values: Record<string, JsonValue> }[];
}

const mapPages = (
  data: ListData | undefined,
  mapPage: (page: RecordPage, index: number) => RecordPage,
): ListData | undefined => (data ? { ...data, pages: data.pages.map(mapPage) } : data);

const applyValues = (data: ListData | undefined, updates: RecordUpdate[]) => {
  const byId = new Map(updates.map((update) => [update.recordId, update.values]));
  return mapPages(data, (page) => ({
    ...page,
    rows: page.rows.map((row) => {
      const values = byId.get(row.id);
      return values ? { ...row, values: { ...row.values, ...values } } : row;
    }),
  }));
};

/** The written records in place of their rows (those not read back leave their row as is). */
const replaceRows = (data: ListData | undefined, written: RecordRow[]) =>
  mapPages(data, (page) => ({ ...page, rows: withWrittenRecords(page.rows, written) }));

const withTotal = (page: RecordPage, delta: number): RecordPage => ({
  ...page,
  total: { ...page.total, count: Math.max(0, page.total.count + delta) },
});

/**
 * Marks every record list stale without refetching it now: the rows a person just touched stay
 * where they are (a re-sort would move them away mid-edit) until the next natural refetch.
 */
const staleLists = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: orpc.records.list.key(), refetchType: "none" });

/** Record reads that show the touched records elsewhere (record page, timeline, home). */
const invalidateRecordReads = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: orpc.records.get.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.related.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.events.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
  ]);

const mergeLabels = (pages: RecordPage[]): ReferenceLabels => {
  const merged: ReferenceLabels = {};
  for (const page of pages) {
    for (const [objectId, labels] of Object.entries(page.referenceLabels)) {
      merged[objectId] = { ...merged[objectId], ...labels };
    }
  }
  return merged;
};

/** The viewer's IANA zone, which date filters ("is today", "on 2026-10-25") are meant in. */
const viewerTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * One object's records for the grid: keyset pages loaded as the grid scrolls, with the view's
 * filter, sorts and search applied server-side, plus optimistic writes against the loaded pages.
 */
export const useRecordList = (params: RecordListParams) => {
  const queryClient = useQueryClient();
  const options = orpc.records.list.infiniteOptions({
    getNextPageParam: (last: RecordPage) => last.nextCursor ?? undefined,
    initialPageParam: undefined,
    input: (cursor: string | undefined) => ({
      cursor,
      filter: params.filter,
      limit: PAGE_SIZE,
      object: params.object,
      search: params.search,
      sorts: params.sorts,
      timeZone: viewerTimeZone(),
    }),
  });
  const queryKey: QueryKey = options.queryKey;
  const query = useInfiniteQuery({ ...options, placeholderData: keepPreviousData });

  const pages = useMemo(() => query.data?.pages ?? [], [query.data]);
  const rows = useMemo(() => pages.flatMap((page) => page.rows), [pages]);
  const referenceLabels = useMemo(() => mergeLabels(pages), [pages]);
  const total = pages[0]?.total ?? null;

  const setList = (update: (data: ListData | undefined) => ListData | undefined) =>
    queryClient.setQueryData<ListData>(queryKey, update);

  // The context is the list as it was, restored when the write fails.
  const updateMany = useMutation<
    { records: RecordRow[]; warning?: WriteWarning },
    Error,
    RecordUpdate[],
    ListData | undefined
  >({
    mutationFn: (updates) => client.records.updateMany({ object: params.object, updates }),
    onError: async (failure, _updates, snapshot) => {
      setList(() => snapshot);
      showWriteError(failure);
      if (isOutcomeUnknown(failure)) {
        // It may have been saved: show the rows as the source has them now.
        await queryClient.invalidateQueries({ queryKey: orpc.records.list.key() });
      }
    },
    onMutate: async (updates) => {
      await queryClient.cancelQueries({ queryKey });
      const snapshot = queryClient.getQueryData<ListData>(queryKey);
      setList((data) => applyValues(data, updates));
      return snapshot;
    },
    onSuccess: async ({ records, warning }) => {
      setList((data) => replaceRows(data, records));
      showWriteWarning(warning);
      await Promise.all([staleLists(queryClient), invalidateRecordReads(queryClient)]);
    },
  });

  /**
   * A failed create or delete: its message, and, when it may have been saved after all, the
   * lists refetched (their rows come from the source).
   */
  const writeFailed = async (failure: Error) => {
    showWriteError(failure);
    if (isOutcomeUnknown(failure)) {
      await queryClient.invalidateQueries({ queryKey: orpc.records.list.key() });
    }
  };

  const create = useMutation({
    mutationFn: ({ records }: RecordCreate) =>
      client.records.create({ object: params.object, records }),
    onError: writeFailed,
    onSuccess: async ({ records, warning }, { at, records: input }) => {
      showWriteWarning(warning);
      const added = records.map((record, index) => {
        const written = recordValuesInput.safeParse(input[index]?.values);
        return createdRow(record, written.success ? written.data : {});
      });
      setList((data) => {
        const placed = withCreatedRows(data?.pages.map((page) => page.rows) ?? [], added, at);
        return mapPages(data, (page, index) => {
          const next = { ...page, rows: placed[index] ?? page.rows };
          return index === 0 ? withTotal(next, added.length) : next;
        });
      });
      await Promise.all([staleLists(queryClient), invalidateRecordReads(queryClient)]);
    },
  });

  const remove = useMutation(
    orpc.records.delete.mutationOptions({
      onError: writeFailed,
      onSuccess: async ({ deleted, warning }, { recordIds }) => {
        const gone = new Set(recordIds);
        setList((data) =>
          mapPages(data, (page, index) => {
            const next = { ...page, rows: page.rows.filter((row) => !gone.has(row.id)) };
            return index === 0 ? withTotal(next, -deleted) : next;
          }),
        );
        toast.success(`Deleted ${deleted} ${deleted === 1 ? "record" : "records"}`);
        showWriteWarning(warning);
        await Promise.all([staleLists(queryClient), invalidateRecordReads(queryClient)]);
      },
    }),
  );

  return { create, query, referenceLabels, remove, rows, total, updateMany };
};
