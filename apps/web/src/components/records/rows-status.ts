import type { InfiniteQueryObserverResult } from "@tanstack/react-query";

import { failureOf } from "@repo/contract/failure";
import type { RecordTotal } from "@repo/contract/record/record-schema";
import type { GridRowsStatus, MoreRows } from "@repo/datagrid/lib/data-grid-rows-status";
import { readFailureOf, readStateOf } from "@repo/plugin-sdk/read-state";

/** What `useInfiniteQuery` answers that the grid's status reads. */
export type ListRead = Pick<
  InfiniteQueryObserverResult<unknown>,
  | "data"
  | "error"
  | "fetchNextPage"
  | "hasNextPage"
  | "isFetching"
  | "isFetchingNextPage"
  | "isFetchNextPageError"
  | "isPlaceholderData"
  | "refetch"
>;

const moreRowsOf = (list: ListRead): MoreRows => {
  if (list.isFetchingNextPage) {
    return { kind: "loading" };
  }
  if (list.isFetchNextPageError) {
    const failure = failureOf(list.error);
    // A stale cursor answers the same on every try: only reading the list again moves on.
    return {
      kind: "failed",
      read: readFailureOf(failure, () => {
        void (failure.kind === "stale" ? list.refetch() : list.fetchNextPage());
      }),
    };
  }
  if (!list.hasNextPage) {
    return { kind: "none" };
  }
  // A refresh of the loaded pages is running: a page asked for now would cancel it.
  if (list.isFetching) {
    return { kind: "loading" };
  }
  return {
    kind: "available",
    load: () => {
      void list.fetchNextPage();
    },
  };
};

/**
 * A paged list as the grid's status. Failures read as everywhere else (`readStateOf`): a failed
 * refresh keeps the rows, unless they're gone or out of reach; then the caller passes none.
 */
export const rowsStatusOf = (list: ListRead, total: RecordTotal | null): GridRowsStatus => {
  const read = readStateOf(list);
  switch (read.kind) {
    case "loading": {
      return { kind: "loading" };
    }
    case "failed":
    case "unavailable": {
      return { kind: "failed", read };
    }
    case "ready": {
      return list.isPlaceholderData
        ? { kind: "replacing", total }
        : { kind: "ready", more: moreRowsOf(list), total };
    }
    default: {
      return read satisfies never;
    }
  }
};
