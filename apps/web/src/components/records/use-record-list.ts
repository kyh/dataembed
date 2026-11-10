"use client";

import { useMemo, useRef } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { toast } from "@repo/ui/components/sonner";

import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { RecordPage, ReferenceLabels } from "@repo/contract/record/record-schema";
import { withTotal } from "@repo/contract/record/record-schema";
import { pluralize } from "@repo/contract/text";
import { undoToast } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import type { WriteInFlight } from "./optimistic-writes";
import { listRows, optimisticWrites } from "./optimistic-writes";
import { rowsStatusOf } from "./rows-status";
import type { UndoDirection, UndoStep } from "./undo-steps";
import { NO_UNDO_STEPS, took, undid, wrote } from "./undo-steps";
import type { NewRowsAt } from "./written-records";
import { withCreatedRows } from "./written-records";

const PAGE_SIZE = 100;
const NO_ROWS: RecordRow[] = [];

type ListData = InfiniteData<RecordPage, string | undefined>;

interface RecordListParams {
  filter: FilterGroup;
  /** Object id. */
  object: string;
  search: string;
  sorts: SortItem[];
  timeZone: string;
}

export interface RecordUpdate {
  recordId: string;
  values: Record<string, JsonValue>;
}

interface RecordCreate {
  at: NewRowsAt;
  records: { values: Record<string, JsonValue> }[];
}

const mapPages = (
  data: ListData | undefined,
  mapPage: (page: RecordPage, index: number) => RecordPage,
): ListData | undefined => (data ? { ...data, pages: data.pages.map(mapPage) } : data);

const mergeLabels = (pages: RecordPage[]): ReferenceLabels => {
  const merged: ReferenceLabels = {};
  for (const page of pages) {
    for (const [objectId, labels] of Object.entries(page.referenceLabels)) {
      merged[objectId] = { ...merged[objectId], ...labels };
    }
  }
  return merged;
};

/**
 * Undo and redo of the grid's writes, from the keyboard or a write's toast, one path: each step
 * is a write's activity entries, taken back by `activity.undo`, which refuses a value changed
 * since (CONFLICT, the mutation's own error toast).
 */
const useUndoSteps = (workspace: string) => {
  const steps = useRef(NO_UNDO_STEPS);
  const { mutateAsync } = useMutation(orpc.activity.undo.mutationOptions());

  const run = async (direction: UndoDirection, step: UndoStep) => {
    steps.current = took(steps.current, direction, step);
    try {
      const { activityIds } = await mutateAsync({ activityIds: [...step], workspace });
      steps.current = undid(steps.current, direction, activityIds);
      toast.success(direction === "undo" ? "Undone" : "Redone");
    } catch {
      // The mutation cache's error toast says why; a refused step stays out of the stacks.
    }
  };
  const latest = (direction: UndoDirection) => {
    const step = steps.current[direction].at(-1);
    if (step) {
      void run(direction, step);
    } else {
      toast(`Nothing to ${direction}`);
    }
  };

  return {
    redo: () => latest("redo"),
    undo: () => latest("undo"),
    wrote: (message: string, step: UndoStep) => {
      steps.current = wrote(steps.current, step);
      const offer = undoToast(message, step, () => {
        void run("undo", step);
      });
      if (offer) {
        toast.success(offer.message, { action: offer.action });
      }
    },
  };
};

/**
 * Writes put their answers into the loaded rows and only mark the list stale (`meta.updated`): a
 * re-sort would move the rows a person just touched away mid-edit.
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
      timeZone: params.timeZone,
      workspace,
    }),
  });
  const { queryKey } = options;
  const query = useInfiniteQuery({ ...options, placeholderData: keepPreviousData });
  const meta = { updated: [queryKey] };
  const undo = useUndoSteps(workspace);

  const pages = useMemo(() => query.data?.pages ?? [], [query.data]);
  const loadedRows = useMemo(() => pages.flatMap((page) => page.rows), [pages]);
  const referenceLabels = useMemo(() => mergeLabels(pages), [pages]);
  const total = pages[0]?.total ?? null;
  const status = rowsStatusOf(query, total);
  // A refresh that finds the rows gone or out of reach fails the list: the grid shows why instead.
  const rows = status.kind === "failed" ? NO_ROWS : loadedRows;

  const setList = (update: (data: ListData | undefined) => ListData | undefined) =>
    queryClient.setQueryData(queryKey, update);

  const writes = optimisticWrites(queryClient, queryKey, listRows);
  const save = useMutation(
    orpc.records.updateMany.mutationOptions<WriteInFlight>({
      meta,
      onError: (_failure, _input, write) => writes.refused(write),
      onMutate: ({ updates }) => writes.start(updates),
      onSuccess: ({ activityIds, records }, _input, write) => {
        writes.stored(write, records);
        undo.wrote(`Updated ${pluralize(records.length, "record")}`, activityIds);
      },
    }),
  );
  const updateMany = (updates: RecordUpdate[]) =>
    save.mutate({ object: params.object, updates, workspace });

  // A create puts its rows `at` the top or the end of the loaded ones in its own `onSuccess`, so
  // before the cache marks the list stale (rows set after that would make it fresh again).
  const insertAt = (at: NewRowsAt) =>
    orpc.records.create.mutationOptions({
      meta,
      onSuccess: ({ records: added }) => {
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
  const create = ({ at, records }: RecordCreate) =>
    (at === "top" ? insertOnTop : insertAtEnd).mutateAsync({
      object: params.object,
      records,
      workspace,
    });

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
    redo: undo.redo,
    referenceLabels,
    remove,
    rows,
    status,
    total,
    undo: undo.undo,
    updateMany,
  };
};
