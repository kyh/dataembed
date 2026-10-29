"use client";

import { useMemo } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type { InfiniteData, QueryKey } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { recordValuesInput } from "@repo/contract/crm/value-schema";
import type {
  RecordPage,
  ReferenceLabels,
  WriteWarning,
  WrittenRecord,
} from "@repo/contract/record/record-schema";
import { pluralize } from "@repo/contract/text";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { showWriteWarning } from "@/lib/show-error";
import { client, inWorkspace, orpc } from "@/orpc/react";

import type { OptimisticWrite } from "./optimistic-writes";
import { withoutWrite, withWrite, writesOver } from "./optimistic-writes";
import { invalidateRecordReads, writeFailed } from "./record-queries";
import type { NewRowsAt } from "./written-records";
import { createdRow, withCreatedRows, withWrittenRecords } from "./written-records";

const PAGE_SIZE = 100;

type ListData = InfiniteData<RecordPage, string | undefined>;

interface RecordListParams {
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

const mapRows = (data: ListData | undefined, mapRow: (row: RecordRow) => RecordRow) =>
  mapPages(data, (page) => ({ ...page, rows: page.rows.map(mapRow) }));

/** The written records in place of their rows (those not read back leave their row as is). */
const replaceRows = (data: ListData | undefined, written: WrittenRecord[]) =>
  mapPages(data, (page) => ({ ...page, rows: withWrittenRecords(page.rows, written) }));

const withTotal = (page: RecordPage, delta: number): RecordPage => ({
  ...page,
  total:
    page.total === null ? null : { ...page.total, count: Math.max(0, page.total.count + delta) },
});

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
  const workspace = useWorkspaceSlug();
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

  // The context is what this save wrote to each loaded record, undone field by field when it
  // fails: other edits made while it was in flight stay (`revertWrite`).
  const updateMany = useMutation<
    { records: WrittenRecord[]; warning?: WriteWarning },
    Error,
    RecordUpdate[],
    ReadonlyMap<string, OptimisticWrite>
  >({
    mutationFn: (updates) =>
      client.records.updateMany({ object: params.object, updates }, inWorkspace(workspace)),
    onError: async (failure, _updates, writes) => {
      if (writes) {
        setList((data) => mapRows(data, (row) => withoutWrite(row, writes)));
      }
      await writeFailed(queryClient, failure);
    },
    onMutate: async (updates) => {
      await queryClient.cancelQueries({ queryKey });
      const loaded = queryClient
        .getQueryData<ListData>(queryKey)
        ?.pages.flatMap((page) => page.rows);
      const writes = writesOver(loaded ?? [], updates);
      setList((data) => mapRows(data, (row) => withWrite(row, writes)));
      return writes;
    },
    onSuccess: async ({ records, warning }) => {
      setList((data) => replaceRows(data, records));
      showWriteWarning(warning);
      await invalidateRecordReads(queryClient, { lists: "stale" });
    },
  });

  const create = useMutation({
    mutationFn: ({ records }: RecordCreate) =>
      client.records.create({ object: params.object, records }, inWorkspace(workspace)),
    onError: (failure) => writeFailed(queryClient, failure),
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
      await invalidateRecordReads(queryClient, { lists: "stale" });
    },
  });

  const remove = useMutation(
    orpc.records.delete.mutationOptions({
      onError: (failure) => writeFailed(queryClient, failure),
      onSuccess: async ({ deleted, warning }, { recordIds }) => {
        const gone = new Set(recordIds);
        setList((data) =>
          mapPages(data, (page, index) => {
            const next = { ...page, rows: page.rows.filter((row) => !gone.has(row.id)) };
            return index === 0 ? withTotal(next, -deleted) : next;
          }),
        );
        toast.success(`Deleted ${pluralize(deleted, "record")}`);
        showWriteWarning(warning);
        await invalidateRecordReads(queryClient, { lists: "stale" });
      },
    }),
  );

  return { create, query, referenceLabels, remove, rows, total, updateMany };
};
