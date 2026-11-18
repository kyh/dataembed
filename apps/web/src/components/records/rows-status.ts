import type { InfiniteQueryObserverResult } from "@tanstack/react-query";

import type { RecordTotal } from "@repo/contract/record/record-schema";
import type { GridRowsStatus } from "@repo/datagrid/lib/data-grid-rows-status";
import { nextPageOf, readStateOf } from "@repo/plugin-sdk/read-state";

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

/**
 * A paged list as the grid's status. Failures read as everywhere else (`readStateOf`): a failed
 * refresh keeps the rows, unless they're gone or out of reach; then the caller passes none.
 */
export const rowsStatusOf = (list: ListRead, total: RecordTotal | null) => {
  const read = readStateOf(list);

  switch (read.kind) {
    case "loading": {
      return { kind: "loading" } satisfies GridRowsStatus;
    }

    case "failed":
    case "unavailable": {
      return { kind: "failed", read } satisfies GridRowsStatus;
    }

    case "ready": {
      return (
        list.isPlaceholderData
          ? { kind: "replacing", total }
          : { kind: "ready", more: nextPageOf(list), total }
      ) satisfies GridRowsStatus;
    }

    default: {
      return read satisfies never;
    }
  }
};
