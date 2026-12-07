import type { Failure, ReadFailure } from "@repo/contract/failure";
import { failureOf, isRetryable } from "@repo/contract/failure";
import type { MoreRows } from "@repo/datagrid/lib/data-grid-rows-status";

export type { MoreRows } from "@repo/datagrid/lib/data-grid-rows-status";

export type ReadState<T> = { kind: "loading" } | { data: T; kind: "ready" } | ReadFailure;

/** Not generic: a read that isn't ready passes for any other's (`if (a.kind !== "ready") return a`). */
export type NotReady = { kind: "loading" } | ReadFailure;

/** What a TanStack result already is: useQuery's, useInfiniteQuery's or useSuspenseQuery's. */
export interface QueryRead<T> {
  data: T | undefined;
  error: Error | null;
  refetch: () => void;
}

const LOADING: NotReady = { kind: "loading" };

/** For an error boundary, which retries by resetting. */
export const readFailureOf = (failure: Failure, retry: () => void) =>
  (isRetryable(failure)
    ? { failure, kind: "failed", retry }
    : { failure, kind: "unavailable" }) satisfies ReadFailure;

/** A reason known without reading (input that doesn't parse): the same on every try. */
export const unreadable = (message: string) =>
  ({
    failure: { kind: "invalid", message },
    kind: "unavailable",
  }) satisfies ReadFailure;

/**
 * What a read shows. A failed refresh keeps what was read, unless the answer says it's gone or out
 * of reach. A retry shows loading: a query with nothing read drops its error as it fetches again.
 * A disabled query (skipToken) stays loading: rule it out first.
 */
export const readStateOf: <T>(query: QueryRead<T>) => ReadState<T> = <T>(query: QueryRead<T>) => {
  const { data, error } = query;

  if (error === null) {
    return data === undefined ? LOADING : { data, kind: "ready" };
  }

  const failure = failureOf(error);

  if (data !== undefined && failure.kind !== "missing" && failure.kind !== "forbidden") {
    return { data, kind: "ready" };
  }

  return readFailureOf(failure, () => {
    query.refetch();
  });
};

/** What useInfiniteQuery's result already is, as far as asking for the next page goes. */
export interface PagedRead {
  error: Error | null;
  fetchNextPage: () => void;
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  refetch: () => void;
}

/** Whether a paged list can read its next page now, and why not when it can't. */
export const nextPageOf = (list: PagedRead) => {
  if (list.isFetchingNextPage) {
    return { kind: "loading" } satisfies MoreRows;
  }

  if (list.isFetchNextPageError) {
    const failure = failureOf(list.error);

    return {
      kind: "failed",
      read: readFailureOf(failure, () => {
        if (failure.kind === "stale") {
          list.refetch();
        } else {
          list.fetchNextPage();
        }
      }),
    } satisfies MoreRows;
  }

  if (!list.hasNextPage) {
    return { kind: "none" } satisfies MoreRows;
  }

  if (list.isFetching) {
    return { kind: "loading" } satisfies MoreRows;
  }

  return {
    kind: "available",
    load: () => {
      list.fetchNextPage();
    },
  } satisfies MoreRows;
};

type FailedRead = Extract<ReadFailure, { kind: "failed" }>;

const isFailed = (read: { kind: string }): read is FailedRead => read.kind === "failed";

/**
 * Two reads laid out as one: unavailable first (a's, then b's), then failed (its retry reads each
 * failed one again), then loading; `layOut` runs once both are ready and may refuse the answers.
 */
export const joinReads = <A, B, T>(
  a: ReadState<A>,
  b: ReadState<B>,
  layOut: (a: A, b: B) => ReadState<T>,
) => {
  if (a.kind === "unavailable") {
    return a;
  }

  if (b.kind === "unavailable") {
    return b;
  }

  const failed = [a, b].filter(isFailed);
  const [first] = failed;

  if (first !== undefined) {
    return {
      failure: first.failure,
      kind: "failed",
      retry: () => {
        for (const read of failed) {
          read.retry();
        }
      },
    } satisfies ReadState<T>;
  }

  return a.kind === "ready" && b.kind === "ready" ? layOut(a.data, b.data) : LOADING;
};
