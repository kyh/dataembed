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

// oRPC's serializer, not JSON: a Date (Map, BigInt…) must reach the client as one, not a string.
const hydration = createHydrationOptions();

/** Same answer on every try: a retry only delays the error (~7 s before "Not found" shows). */
const DETERMINISTIC_CODES: ReadonlySet<string> = new Set([
  "BAD_REQUEST",
  "CONFLICT",
  "FORBIDDEN",
  "NOT_FOUND",
  "PRECONDITION_FAILED",
  "UNAUTHORIZED",
]);

export const shouldRetryQuery = (failureCount: number, error: Error): boolean =>
  !(error instanceof ORPCError && DETERMINISTIC_CODES.has(error.code)) && failureCount < 2;

/**
 * On the server a query gets one try: a read the page didn't prefetch fails at once (the browser
 * link doesn't run there), and the browser retries after hydration anyway.
 */
type QueryClientEnvironment = "browser" | "server";

/**
 * Resolves once the reads `targets` name have landed. `written` (`meta.updated`) already hold the
 * answer: only marked stale, so the rows a person just touched don't jump.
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
 * A vanished table or column (`tableChangedData`) makes the shown objects stale. Read now and again
 * once the sync the refusal started has flagged what went: the server answers before it runs.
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
 * Applies every mutation's declared `invalidates` once it settles, failed or not (a refusal means
 * the caller's reads are stale); TanStack Query awaits this, so a mutation stays pending until its
 * reads land. Overlapping writes of one procedure refresh once, after the last answers: a read
 * mid-flight would show what was stored before it. After a failure, `meta.updated` is read too.
 */
const createMutationCache = () => {
  const answered = new WeakSet<object>();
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
        // Next detects dynamic pages by its own server errors, and redacts errors itself.
        shouldRedactErrors: () => false,
      },
      hydrate: hydration.hydrate,
      queries: {
        retry: environment === "server" ? false : shouldRetryQuery,
        // Above 0 so the client doesn't refetch what SSR just handed it.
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
