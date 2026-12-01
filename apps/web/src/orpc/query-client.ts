import { createHydrationOptions, SharedUtils } from "@orpc/tanstack-query";
import type { InvalidationTarget } from "@repo/contract/access";
import { invalidationsOf, leavesWorkspace } from "@repo/contract/agent-catalog";
import { refusalReasonOf } from "@repo/contract/error-data";
import { failureOf } from "@repo/contract/failure";
import {
  defaultShouldDehydrateQuery,
  MutationCache,
  partialMatchKey,
  QueryCache,
  QueryClient,
} from "@tanstack/react-query";
import type { Query, QueryKey } from "@tanstack/react-query";
import { z } from "zod";

import { showError } from "#/lib/show-error.ts";

const hydration = createHydrationOptions();

const operationKey = (path: string[]) => new SharedUtils(path, {}).key();

/**
 * Only a transient failure: a final one answers the same on every try (a retry only delays it),
 * and a stale one waits for a click, once the table sync it started has settled.
 */
export const shouldRetryQuery = (failureCount: number, error: Error) =>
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
  targets: readonly InvalidationTarget[],
  written: readonly QueryKey[] = [],
  unread: ReadonlySet<Query> = new Set(),
) => {
  const cache = queryClient.getQueryCache();

  const kept = new Set(
    written
      .flatMap((queryKey) => cache.findAll({ queryKey }))
      .filter((query) => !unread.has(query)),
  );

  const keys = targets.map((target) => operationKey(target.split(".")));

  const isTarget = (query: Query) =>
    unread.has(query) || keys.some((queryKey) => partialMatchKey(query.queryKey, queryKey));

  await queryClient.cancelQueries({ predicate: (query) => unread.has(query) });
  await Promise.all([
    queryClient.invalidateQueries({ predicate: (query) => kept.has(query), refetchType: "none" }),
    queryClient.invalidateQueries({ predicate: (query) => !kept.has(query) && isTarget(query) }),
  ]);
};

const refreshObjectsOn = (queryClient: QueryClient, error: Error) => {
  const reason = refusalReasonOf(error);

  if (reason === "table-changed" || reason === "schema-ran") {
    void invalidateReads(queryClient, ["objects"]);
  }
};

/** How often a read that says a table sync is under way is read again. */
export const TABLE_SYNC_POLL_MS = 2000;

const syncingSource = z.object({ health: z.object({ state: z.literal("syncing") }) });

const SYNC_SIGNALS = [
  {
    key: operationKey(["objects", "list"]),
    saysSo: z.object({ syncing: z.literal(true) }),
  },
  {
    key: operationKey(["dataSources", "get"]),
    saysSo: z.object({ dataSource: syncingSource }),
  },
  {
    key: operationKey(["dataSources", "list"]),
    saysSo: z.object({
      dataSources: z
        .array(z.unknown())
        .refine((sources) => sources.some((source) => syncingSource.safeParse(source).success)),
    }),
  },
];

const saysSyncing = (query: Pick<Query, "queryKey" | "state">) =>
  SYNC_SIGNALS.some(
    ({ key, saysSo }) =>
      partialMatchKey(query.queryKey, key) && saysSo.safeParse(query.state.data).success,
  );

const SYNCED_READS = invalidationsOf(["dataSources", "sync"]);

const followTableSync = (queryClient: QueryClient) => {
  for (const { key } of SYNC_SIGNALS) {
    queryClient.setQueryDefaults(key, {
      refetchInterval: (query) =>
        query.state.status !== "error" && saysSyncing(query) ? TABLE_SYNC_POLL_MS : false,
    });
  }

  const syncing = new Set<string>();
  const judged = new Map<string, number>();
  const queryCache = queryClient.getQueryCache();
  queryCache.subscribe(({ query: { queryHash }, type }) => {
    const query = queryCache.get(queryHash);

    if (type === "removed" || query === undefined) {
      syncing.delete(queryHash);
      judged.delete(queryHash);

      return;
    }

    if (judged.get(queryHash) === query.state.dataUpdateCount) {
      return;
    }

    judged.set(queryHash, query.state.dataUpdateCount);

    if (saysSyncing(query)) {
      syncing.add(queryHash);
    } else if (syncing.delete(queryHash)) {
      syncing.clear();
      void invalidateReads(queryClient, SYNCED_READS, [query.queryKey]);
    }
  });
};

const orpcMutationKey = z.tuple([z.array(z.string()), z.object({ type: z.literal("mutation") })]);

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

      const refetched = invalidateReads(
        client,
        invalidationsOf(path),
        left.failed ? undefined : mutation.meta?.updated,
        new Set(left.unread),
      );

      if (error === null) {
        await refetched;
      }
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
        shouldRedactErrors: () => false,
      },
      hydrate: hydration.hydrate,
      queries: {
        retry: environment === "server" ? false : shouldRetryQuery,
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

  if (environment === "browser") {
    followTableSync(queryClient);
  }

  return queryClient;
};
