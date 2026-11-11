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
import { refusalReasonOf } from "@repo/contract/error-data";
import { failureOf } from "@repo/contract/failure";
import { showError } from "@/lib/show-error";

// oRPC's serializer, not JSON: a Date (Map, BigInt…) must reach the client as one, not a string.
const hydration = createHydrationOptions();

/**
 * Only a transient failure: a final one answers the same on every try (a retry only delays it),
 * and a stale one waits for a click, once the table sync it started has settled.
 */
export const shouldRetryQuery = (failureCount: number, error: Error): boolean =>
  failureOf(error).kind === "transient" && failureCount < 2;

/**
 * On the server a query gets one try: a read the page didn't prefetch fails at once (the browser
 * link doesn't run there), and the browser retries after hydration anyway.
 */
type QueryClientEnvironment = "browser" | "server";

/**
 * Resolves once the reads `targets` name have landed. `written` (`meta.updated`) already hold the
 * answer: only marked stale, so the rows a person just touched don't jump. Not those in `unread`,
 * whose first load was running when the write started: it may predate the write, so it's dropped
 * and read again (a refetch would join it).
 */
export const invalidateReads = async (
  queryClient: QueryClient,
  targets: readonly ReadTarget[],
  written: readonly QueryKey[] = [],
  unread: ReadonlySet<Query> = new Set(),
) => {
  const cache = queryClient.getQueryCache();
  const kept = new Set(
    written
      .flatMap((queryKey) => cache.findAll({ queryKey }))
      .filter((query) => !unread.has(query)),
  );
  const keys = targets.map((target) => generateOperationKey(target.split(".")));
  const isTarget = (query: Query) =>
    unread.has(query) || keys.some((queryKey) => partialMatchKey(query.queryKey, queryKey));
  await queryClient.cancelQueries({ predicate: (query) => unread.has(query) });
  await Promise.all([
    queryClient.invalidateQueries({ predicate: (query) => kept.has(query), refetchType: "none" }),
    queryClient.invalidateQueries({ predicate: (query) => !kept.has(query) && isTarget(query) }),
  ]);
};

/** About how long the sync a refusal starts takes to land what changed. */
export const TABLE_SYNC_SETTLE_MS = 3000;

/**
 * The shown objects don't match the source: a table or column vanished (`table-changed`), or a
 * schema change ran without its fields being set up (`schema-ran`). Either way the refusal
 * started a sync: read now and again once it has had time, since the server answers before it runs.
 */
const refreshObjectsOn = (queryClient: QueryClient, error: Error) => {
  const reason = refusalReasonOf(error);
  if (reason !== "table-changed" && reason !== "schema-ran") {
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
 * mid-flight would show what was stored before it. A dry run isn't waited for, since it stores
 * nothing a read could miss. After a failure, `meta.updated` is read too,
 * and after a save, those of it still on their first load when it started.
 */
const createMutationCache = () => {
  const answered = new WeakSet<object>();
  const firstLoads = new WeakMap<object, Query[]>();
  const meanwhile = new Map<string, { failed: boolean; unread: Query[] }>();
  return new MutationCache({
    onError: (error, _variables, _onMutateResult, mutation, { client }) => {
      if (mutation.meta?.errorToast !== false) {
        showError(error);
      }
      refreshObjectsOn(client, error);
    },
    onMutate: (_variables, mutation, { client }) => {
      const cache = client.getQueryCache();
      firstLoads.set(
        mutation,
        (mutation.meta?.updated ?? [])
          .flatMap((queryKey) => cache.findAll({ queryKey }))
          .filter((query) => query.state.data === undefined),
      );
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
      const left = meanwhile.get(procedure) ?? { failed: false, unread: [] };
      if (error === null) {
        left.unread.push(...(firstLoads.get(mutation) ?? []));
      } else {
        left.failed = true;
      }
      const overlapping = client.isMutating({
        mutationKey,
        predicate: (other) =>
          !answered.has(other) && !other.state.isPaused && other.meta?.writesNothing !== true,
      });
      if (overlapping > 0) {
        meanwhile.set(procedure, left);
        return;
      }
      meanwhile.delete(procedure);
      if (!left.failed && leavesWorkspace(path)) {
        return;
      }
      await invalidateReads(
        client,
        invalidationsOf(path),
        left.failed ? undefined : mutation.meta?.updated,
        new Set(left.unread),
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
