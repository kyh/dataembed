"use client";

import type { RecordNouns } from "@repo/contract/object/object-schema";
import { recordsChanged } from "@repo/contract/object/object-schema";
import type { CrmRecord, ListRecordsInput, RecordPage } from "@repo/contract/record/record-schema";
import { mergeReferenceLabels, withTotal } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";
import type { ViewQuery } from "@repo/plugin-sdk/contributions/view-types";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { toastUndo } from "#/components/activity/use-undo.ts";
import { useWorkspaceSlug } from "#/components/app/workspace-slug.ts";
import { orpc } from "#/orpc/client.ts";

import {
  inRecordPages,
  storeRecords,
  usePendingValues,
  withPendingValues,
} from "./optimistic-writes.ts";
import { rowsStatusOf } from "./rows-status.ts";
import type { ActivityIds, UndoDirection, UndoStep } from "./undo-steps.ts";
import { undoSteps } from "./undo-steps.ts";
import type { NewRowsAt } from "./written-records.ts";
import { withCreatedRows } from "./written-records.ts";

const PAGE_SIZE = 100;
const NO_ROWS: CrmRecord[] = [];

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
) => (data ? { ...data, pages: data.pages.map(mapPage) } : data);

interface Saved {
  activityIds: ActivityIds;
  message: string;
}

const loggedBy = async (saving: Promise<Saved>) => {
  const { activityIds } = await saving;

  return activityIds;
};

const useUndoSteps = (workspace: string) => {
  // oxlint-disable-next-line react/hook-use-state -- made once for the list's life: nothing sets it
  const [steps] = useState(undoSteps);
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

      const saved = await saving.catch(() => null);

      if (saved) {
        toastUndo(saved.message, saved.activityIds, () => {
          void take("undo", step);
        });
      }
    },
  };
};

export const useViewRows = (params: ObjectViewQuery, dateRange?: ListRecordsInput["dateRange"]) => {
  const workspace = useWorkspaceSlug();

  const options = orpc.records.list.infiniteOptions({
    getNextPageParam: (last: RecordPage) => last.nextCursor ?? undefined,
    initialPageParam: undefined,
    input: (cursor: string | undefined) => ({
      cursor,
      filter: params.filter,
      limit: PAGE_SIZE,
      dateRange,
      object: params.object,
      search: params.search,
      sorts: [...params.sorts],
      timeZone: params.timeZone,
      workspace,
    }),
  });

  const { queryKey } = options;
  const query = useInfiniteQuery({ ...options, placeholderData: keepPreviousData });
  const pending = usePendingValues({ object: params.object, workspace });
  const pages = useMemo(() => query.data?.pages ?? [], [query.data]);

  const loadedRows = useMemo(
    () => pages.flatMap((page) => page.records.map((row) => withPendingValues(row, pending))),
    [pages, pending],
  );

  const referenceLabels = useMemo(() => mergeReferenceLabels(pages), [pages]);
  const total = pages[0]?.total ?? null;
  const status = rowsStatusOf(query, total);
  const rows = status.kind === "failed" ? NO_ROWS : loadedRows;

  return { queryKey, referenceLabels, rows, status, total };
};

/**
 * Writes put their answers into the loaded rows and only mark the list stale (`meta.updated`): a
 * re-sort would move the rows a person just touched away mid-edit.
 */
export const useRecordList = (params: ObjectViewQuery, nouns: RecordNouns) => {
  const workspace = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const { queryKey, referenceLabels, rows, status, total } = useViewRows(params);
  const meta = { updated: [queryKey] };
  const undo = useUndoSteps(workspace);

  const setList = (update: (data: ListData | undefined) => ListData | undefined) =>
    queryClient.setQueryData(queryKey, update);

  const save = useMutation(
    orpc.records.update.mutationOptions<typeof queryKey>({
      meta,
      onMutate: async () => {
        await queryClient.cancelQueries({ queryKey });

        return queryKey;
      },
      onSuccess: ({ records }, _input, startedOn) => {
        storeRecords(queryClient, startedOn, inRecordPages, records);
        storeRecords(queryClient, queryKey, inRecordPages, records);
      },
    }),
  );

  const saved = async (updates: RecordUpdate[]) => {
    const { activityIds, records } = await save.mutateAsync({
      object: params.object,
      records: updates,
      workspace,
    });

    return { activityIds, message: recordsChanged(nouns, records.length, "updated") };
  };

  const update = (updates: RecordUpdate[]) => {
    void undo.wrote(saved(updates));
  };

  const insertAt = (at: NewRowsAt) =>
    orpc.records.create.mutationOptions({
      meta,
      onSuccess: ({ records: added }) => {
        setList((data) => {
          const placed = withCreatedRows(data?.pages.map((page) => page.records) ?? [], added, at);

          return mapPages(data, (page, index) => {
            const next = { ...page, records: placed[index] ?? page.records };

            return index === 0 ? withTotal(next, added.length) : next;
          });
        });
      },
    });

  const insertOnTop = useMutation(insertAt("top"));
  const insertAtEnd = useMutation(insertAt("end"));

  const create = async ({ at, records }: RecordCreate) =>
    await (at === "top" ? insertOnTop : insertAtEnd).mutateAsync({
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
            const next = { ...page, records: page.records.filter((row) => !gone.has(row.id)) };

            return index === 0 ? withTotal(next, -deleted) : next;
          }),
        );
        toast.success(recordsChanged(nouns, deleted, "deleted"));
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
    update,
  };
};
