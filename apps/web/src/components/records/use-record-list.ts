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

import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { RecordPage, ReferenceLabels } from "@repo/contract/record/record-schema";
import { withTotal } from "@repo/contract/record/record-schema";
import { pluralize } from "@repo/contract/text";
import type { ViewQuery } from "@repo/plugin-sdk/contributions/view-types";
import { undoToast } from "@/components/activity/use-undo";
import { useWorkspaceSlug } from "@/components/app/workspace-provider";
import { orpc } from "@/orpc/client";

import type { WriteInFlight } from "./optimistic-writes";
import { listRows, optimisticWrites } from "./optimistic-writes";
import { rowsStatusOf } from "./rows-status";
import type { ActivityIds, UndoDirection, UndoStep, UndoSteps } from "./undo-steps";
import { undoSteps } from "./undo-steps";
import type { NewRowsAt } from "./written-records";
import { withCreatedRows } from "./written-records";

const PAGE_SIZE = 100;
const NO_ROWS: RecordRow[] = [];

type ListData = InfiniteData<RecordPage, string | undefined>;

/** A view's query of one object (its id): what the list and its export read. */
export type ObjectViewQuery = ViewQuery & { object: string };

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

/** A write as it answered: the toast it shows, and what undoing it takes back. */
interface Saved {
  activityIds: ActivityIds;
  message: string;
}

const loggedBy = async (saving: Promise<Saved>): Promise<ActivityIds> => {
  const { activityIds } = await saving;
  return activityIds;
};

/**
 * Undo and redo of the grid's writes, from the keyboard or a write's toast, one path: each step
 * is a write's activity entries, taken back by `activity.undo`, which refuses a value changed
 * since (CONFLICT, the mutation's own error toast).
 */
const useUndoSteps = (workspace: string) => {
  const stepsRef = useRef<UndoSteps | null>(null);
  if (stepsRef.current === null) {
    stepsRef.current = undoSteps();
  }
  const steps = stepsRef.current;
  const { mutateAsync } = useMutation(orpc.activity.undo.mutationOptions());
  const takeBack = async (activityIds: ActivityIds) => {
    const answer = await mutateAsync({ activityIds: [...activityIds], workspace });
    return answer.activityIds;
  };

  const take = async (direction: UndoDirection, step?: UndoStep) => {
    const outcome = await steps.take(direction, takeBack, step);
    switch (outcome.kind) {
      case "none": {
        toast(`Nothing to ${direction}`);
        break;
      }
      case "taken": {
        toast.success(direction === "undo" ? "Undone" : "Redone");
        break;
      }
      case "failed": {
        break;
      }
      default: {
        outcome satisfies never;
      }
    }
  };
  return {
    redo: () => {
      void take("redo");
    },
    undo: () => {
      void take("undo");
    },
    wrote: async (saving: Promise<Saved>) => {
      const step = steps.wrote(loggedBy(saving));
      try {
        const { activityIds, message } = await saving;
        const offer = undoToast(message, activityIds, () => {
          void take("undo", step);
        });
        if (offer) {
          toast.success(offer.message, { action: offer.action });
        }
      } catch {
        // The mutation cache's error toast says why the write failed.
      }
    },
  };
};

/**
 * Writes put their answers into the loaded rows and only mark the list stale (`meta.updated`): a
 * re-sort would move the rows a person just touched away mid-edit.
 */
export const useRecordList = (params: ObjectViewQuery) => {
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
      sorts: [...params.sorts],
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
      onSuccess: ({ records }, _input, write) => writes.stored(write, records),
    }),
  );
  const saved = async (updates: RecordUpdate[]): Promise<Saved> => {
    const { activityIds, records } = await save.mutateAsync({
      object: params.object,
      updates,
      workspace,
    });
    return { activityIds, message: `Updated ${pluralize(records.length, "record")}` };
  };
  // On the undo stack as it's issued, so undo takes it even before it's saved.
  const updateMany = (updates: RecordUpdate[]) => {
    void undo.wrote(saved(updates));
  };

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
