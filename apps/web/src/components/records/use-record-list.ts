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
import type { RecordPage, ReferenceLabels } from "@repo/contract/record/record-schema";
import { showError } from "@/lib/show-error";
import { client, orpc } from "@/orpc/react";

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

const replaceRows = (data: ListData | undefined, rows: RecordRow[]) => {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return mapPages(data, (page) => ({
    ...page,
    rows: page.rows.map((row) => byId.get(row.id) ?? row),
  }));
};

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
    { records: RecordRow[] },
    Error,
    RecordUpdate[],
    ListData | undefined
  >({
    mutationFn: (updates) => client.records.updateMany({ object: params.object, updates }),
    onError: (error, _updates, snapshot) => {
      setList(() => snapshot);
      showError(error);
    },
    onMutate: async (updates) => {
      await queryClient.cancelQueries({ queryKey });
      const snapshot = queryClient.getQueryData<ListData>(queryKey);
      setList((data) => applyValues(data, updates));
      return snapshot;
    },
    onSuccess: async ({ records }) => {
      setList((data) => replaceRows(data, records));
      await Promise.all([staleLists(queryClient), invalidateRecordReads(queryClient)]);
    },
  });

  const create = useMutation(
    orpc.records.create.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: async ({ record }) => {
        // The new row goes on top of what's loaded, where the person is looking.
        setList((data) =>
          mapPages(data, (page, index) =>
            index === 0 ? withTotal({ ...page, rows: [record, ...page.rows] }, 1) : page,
          ),
        );
        await Promise.all([staleLists(queryClient), invalidateRecordReads(queryClient)]);
      },
    }),
  );

  const remove = useMutation(
    orpc.records.delete.mutationOptions({
      onError: (error) => showError(error),
      onSuccess: async ({ deleted }, { recordIds }) => {
        const gone = new Set(recordIds);
        setList((data) =>
          mapPages(data, (page, index) => {
            const next = { ...page, rows: page.rows.filter((row) => !gone.has(row.id)) };
            return index === 0 ? withTotal(next, -deleted) : next;
          }),
        );
        toast.success(`Deleted ${deleted} ${deleted === 1 ? "record" : "records"}`);
        await Promise.all([staleLists(queryClient), invalidateRecordReads(queryClient)]);
      },
    }),
  );

  return { create, query, referenceLabels, remove, rows, total, updateMany };
};
