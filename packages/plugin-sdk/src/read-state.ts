import type { Failure, FinalFailure, RetryableFailure } from "@repo/contract/failure";
import { failureOf, isRetryable } from "@repo/contract/failure";

/** Why a read shows nothing: `retry` only where another try may answer differently. */
export type ReadFailure =
  | { failure: FinalFailure; kind: "unavailable" }
  | { failure: RetryableFailure; kind: "failed"; retry: () => void };
export type ReadState<T> = { kind: "loading" } | { data: T; kind: "ready" } | ReadFailure;
/** Not generic: a read that isn't ready passes for any other's (`if (a.kind !== "ready") return a`). */
export type NotReady = { kind: "loading" } | ReadFailure;

/** What a TanStack result already is: useQuery's, useInfiniteQuery's or useSuspenseQuery's. */
export interface QueryRead<T> {
  data: T | undefined;
  error: Error | null;
  isFetching: boolean;
  refetch: () => void;
}

const LOADING: NotReady = { kind: "loading" };

/** For an error boundary, which retries by resetting. */
export const readFailureOf = (failure: Failure, retry: () => void): ReadFailure =>
  isRetryable(failure) ? { failure, kind: "failed", retry } : { failure, kind: "unavailable" };

/** A reason known without reading (input that doesn't parse): the same on every try. */
export const unreadable = (message: string): ReadFailure => ({
  failure: { kind: "invalid", message },
  kind: "unavailable",
});

/**
 * What a read shows. A failed refresh keeps what was read, unless the answer says it's gone or out
 * of reach; a retry under way shows loading, but a final failure doesn't flicker on a background
 * refetch. A disabled query (skipToken) stays loading: rule it out first.
 */
export const readStateOf = <T>(query: QueryRead<T>): ReadState<T> => {
  const { data, error } = query;
  if (error === null) {
    return data === undefined ? LOADING : { data, kind: "ready" };
  }
  const failure = failureOf(error);
  if (data !== undefined && failure.kind !== "missing" && failure.kind !== "forbidden") {
    return { data, kind: "ready" };
  }
  if (isRetryable(failure) && query.isFetching) {
    return LOADING;
  }
  return readFailureOf(failure, () => {
    query.refetch();
  });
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
): ReadState<T> => {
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
    };
  }
  return a.kind === "ready" && b.kind === "ready" ? layOut(a.data, b.data) : LOADING;
};
