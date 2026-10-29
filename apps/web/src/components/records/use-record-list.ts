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
  WrittenRecord,
} from "@repo/contract/record/record-schema";
import { pluralize } from "@repo/contract/text";
import { orpc } from "@/orpc/client";

import type { OptimisticWrite } from "./optimistic-writes";
import { withoutWrite, withWrite, writesOver } from "./optimistic-writes";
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
 *
 * Its writes put their answers into the loaded rows, and their effects (`mutation-effects.ts`)
 * refresh every other read of records. The list itself is only marked stale (`meta.updated`): the
 * rows a person just touched stay where they are (a re-sort would move them away mid-edit) until
 * the next natural refetch.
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
  const meta = { updated: [queryKey] };

  const pages = useMemo(() => query.data?.pages ?? [], [query.data]);
  const rows = useMemo(() => pages.flatMap((page) => page.rows), [pages]);
  const referenceLabels = useMemo(() => mergeLabels(pages), [pages]);
  const total = pages[0]?.total ?? null;

  const setList = (update: (data: ListData | undefined) => ListData | undefined) =>
    queryClient.setQueryData<ListData>(queryKey, update);

  // The context is what this save wrote to each loaded record, undone field by field when it
  // fails: other edits made while it was in flight stay (`revertWrite`).
  const save = useMutation(
    orpc.records.updateMany.mutationOptions<ReadonlyMap<string, OptimisticWrite>>({
      meta,
      onError: (_failure, _input, writes) => {
        if (writes) {
          setList((data) => mapRows(data, (row) => withoutWrite(row, writes)));
        }
      },
      onMutate: async ({ updates }) => {
        await queryClient.cancelQueries({ queryKey });
        const loaded = queryClient
          .getQueryData<ListData>(queryKey)
          ?.pages.flatMap((page) => page.rows);
        const writes = writesOver(
          loaded ?? [],
          updates.map(({ recordId, values }) => {
            const parsed = recordValuesInput.safeParse(values);
            return { recordId, values: parsed.success ? parsed.data : {} };
          }),
        );
        setList((data) => mapRows(data, (row) => withWrite(row, writes)));
        return writes;
      },
      onSuccess: ({ records }) => {
        setList((data) => replaceRows(data, records));
      },
    }),
  );
  const updateMany = (updates: RecordUpdate[]) => save.mutate({ object: params.object, updates });

  // A create puts its rows `at` the top or the end of the loaded ones in its own `onSuccess`, so
  // before its effects mark the list stale (rows set after that would make it fresh again).
  const insertAt = (at: NewRowsAt) =>
    orpc.records.create.mutationOptions({
      meta,
      onSuccess: (answer, { records }) => {
        const added = answer.records.map((record, index) => {
          const written = recordValuesInput.safeParse(records[index]?.values);
          return createdRow(record, written.success ? written.data : {});
        });
        setList((data) => {
          const placed = withCreatedRows(data?.pages.map((page) => page.rows) ?? [], added, at);
          return mapPages(data, (page, index) => {
            const next = { ...page, rows: placed[index] ?? page.rows };
            return index === 0 ? withTotal(next, added.length) : next;
          });
        });
      },
    });
  const insertOnTop = useMutation(insertAt("top"));
  const insertAtEnd = useMutation(insertAt("end"));
  /** Creates records, their rows shown `at` the top or the end of the loaded ones. */
  const create = ({ at, records }: RecordCreate) =>
    (at === "top" ? insertOnTop : insertAtEnd).mutateAsync({ object: params.object, records });

  const remove = useMutation(
    orpc.records.delete.mutationOptions({
      meta,
      onSuccess: ({ deleted }, { recordIds }) => {
        const gone = new Set(recordIds);
        setList((data) =>
          mapPages(data, (page, index) => {
            const next = { ...page, rows: page.rows.filter((row) => !gone.has(row.id)) };
            return index === 0 ? withTotal(next, -deleted) : next;
          }),
        );
        toast.success(`Deleted ${pluralize(deleted, "record")}`);
      },
    }),
  );

  return {
    create,
    creating: insertOnTop.isPending || insertAtEnd.isPending,
    query,
    referenceLabels,
    remove,
    rows,
    total,
    updateMany,
  };
};
