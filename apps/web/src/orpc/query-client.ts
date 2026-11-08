import { ORPCError } from "@orpc/client";
import { createHydrationOptions, generateOperationKey } from "@orpc/tanstack-query";
import {
  defaultShouldDehydrateQuery,
  MutationCache,
  partialMatchKey,
  QueryCache,
  QueryClient,
} from "@tanstack/react-query";
import type { Query, QueryKey } from "@tanstack/react-query";
import { z } from "zod";

import type { ReadTarget } from "@repo/contract/access";
import { invalidationsOf, leavesWorkspace } from "@repo/contract/agent-catalog";
import { tableChangedData } from "@repo/contract/error-data";
import { showError } from "@/lib/show-error";

// oRPC's own serializer, so dehydrated data round-trips every type the RPC
// protocol supports (Date, Map, Set, BigInt, URL, NaN, Infinity) — plain JSON would
// hand the client a string where the server had a Date.
const hydration = createHydrationOptions();

/**
 * Answers that will be the same on every try: an unknown id, rejected input, missing access. A
 * retry only delays the error (three tries with backoff is ~7 s before "Not found" shows).
 */
const DETERMINISTIC_CODES: ReadonlySet<string> = new Set([
  "BAD_REQUEST",
  "CONFLICT",
  "FORBIDDEN",
  "NOT_FOUND",
  "PRECONDITION_FAILED",
  "UNAUTHORIZED",
]);

/** Retries a failed query twice, unless the server's answer won't change. */
export const shouldRetryQuery = (failureCount: number, error: Error): boolean =>
  !(error instanceof ORPCError && DETERMINISTIC_CODES.has(error.code)) && failureCount < 2;

/**
 * Where the client runs. On the server (RSC prefetch, SSR) a query gets one try: the prefetch
 * calls procedures in-process, a read the page didn't prefetch fails at once (the browser link
 * doesn't run on the server), and the browser retries after hydration anyway.
 */
type QueryClientEnvironment = "browser" | "server";

/**
 * Invalidates the reads `targets` name (`orpc.records.key()`, `orpc.records.get.key()`): those a
 * page shows are read again, and this resolves once they landed. `written` are queries the caller
 * already put the answer into (`meta.updated`): only marked stale, so the rows a person just
 * touched stay where they are until the next natural refetch.
 */
export const invalidateReads = async (
  queryClient: QueryClient,
  targets: readonly ReadTarget[],
  written: readonly QueryKey[] = [],
) => {
  const cache = queryClient.getQueryCache();
  const kept = new Set(written.flatMap((queryKey) => cache.findAll({ queryKey })));
  const keys = targets.map((target) => generateOperationKey(target.split(".")));
  const isTarget = (query: Query) =>
    keys.some((queryKey) => partialMatchKey(query.queryKey, queryKey));
  await Promise.all([
    queryClient.invalidateQueries({ predicate: (query) => kept.has(query), refetchType: "none" }),
    queryClient.invalidateQueries({ predicate: (query) => !kept.has(query) && isTarget(query) }),
  ]);
};

/** About how long the sync a vanished table's refusal starts takes to flag its object missing. */
export const TABLE_SYNC_SETTLE_MS = 3000;

/**
 * A refusal saying a table or column is gone from its database (`tableChangedData`) means the
 * objects this client shows are out of date. They are read now (an object already flagged shows
 * Missing) and again once the sync the refusal started has had time to flag what went: the server
 * answers before that sync runs.
 */
const refreshObjectsOn = (queryClient: QueryClient, error: Error) => {
  if (!(error instanceof ORPCError) || !tableChangedData.safeParse(error.data).success) {
    return;
  }
  const refresh = () => {
    void invalidateReads(queryClient, ["objects"]);
  };
  refresh();
  setTimeout(refresh, TABLE_SYNC_SETTLE_MS);
};

const orpcMutationKey = z.tuple([z.array(z.string()), z.object({ type: z.literal("mutation") })]);

/**
 * Every mutation's invalidations, applied once, here: the reads its procedure's access declares
 * (`invalidates`, found by the mutation key oRPC gives it), when it settles, failed or not. It
 * stays pending until they landed: its own `onSuccess` (close a dialog, navigate) runs first, and
 * TanStack Query awaits this before the mutation resolves. A write that took the person out of
 * the workspace (`leavesWorkspace`) reads nothing again: the workspace's reads went with it.
 *
 * Writes of one procedure that overlap refresh once, after the last call of them answers: a read
 * while another is in flight would show what was stored before it. One queued behind this one in
 * a mutation scope is paused, and waits for this one's reads. When one of them failed, what the
 * callers wrote into (`meta.updated`) is read again too: the failure puts it in doubt.
 *
 * A call that writes nothing (`meta.writesNothing`, a dry run) reads nothing again, unless it
 * failed. A failure is an error toast unless the mutation shows it itself (`meta.errorToast:
 * false`).
 */
const createMutationCache = () => {
  // Pending mutations whose call has answered: they only wait for their reads now.
  const answered = new WeakSet<object>();
  // Procedures a write of failed while another of them was still on its way.
  const failedMeanwhile = new Set<string>();
  return new MutationCache({
    onError: (error, _variables, _onMutateResult, mutation, { client }) => {
      if (mutation.meta?.errorToast !== false) {
        showError(error);
      }
      refreshObjectsOn(client, error);
    },
    onSettled: async (_data, error, _variables, _onMutateResult, mutation, { client }) => {
      answered.add(mutation);
      if (error === null && mutation.meta?.writesNothing === true) {
        return;
      }
      const { mutationKey } = mutation.options;
      const key = orpcMutationKey.safeParse(mutationKey);
      if (!key.success) {
        return;
      }
      const [path] = key.data;
      const procedure = path.join(".");
      const overlapping = client.isMutating({
        mutationKey,
        predicate: (other) => !answered.has(other) && !other.state.isPaused,
      });
      if (overlapping > 0) {
        if (error !== null) {
          failedMeanwhile.add(procedure);
        }
        return;
      }
      const failed = failedMeanwhile.delete(procedure) || error !== null;
      if (!failed && leavesWorkspace(path)) {
        return;
      }
      await invalidateReads(
        client,
        invalidationsOf(path),
        failed ? undefined : mutation.meta?.updated,
      );
    },
  });
};

export const createQueryClient = (environment: QueryClientEnvironment = "browser") => {
  const queryClient: QueryClient = new QueryClient({
    defaultOptions: {
      dehydrate: {
        ...hydration.dehydrate,
        shouldDehydrateQuery: (query) =>
          defaultShouldDehydrateQuery(query) || query.state.status === "pending",
        shouldRedactErrors: () =>
          // We should not catch Next.js server errors
          // as that's how Next.js detects dynamic pages
          // so we cannot redact them.
          // Next.js also automatically redacts errors for us
          // with better digests.
          false,
      },
      hydrate: hydration.hydrate,
      queries: {
        retry: environment === "server" ? false : shouldRetryQuery,
        // With SSR, we usually want to set some default staleTime
        // above 0 to avoid refetching immediately on the client
        staleTime: 30 * 1000,
      },
    },
    mutationCache: createMutationCache(),
    queryCache: new QueryCache({
      onError: (error) => {
        if (environment === "browser") {
          refreshObjectsOn(queryClient, error);
        }
      },
    }),
  });
  return queryClient;
};
