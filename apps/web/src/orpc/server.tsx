import "server-only";

import { cache } from "react";
import { io } from "next/cache";
import { headers } from "next/headers";
import { appRouter, createORPCContext } from "@repo/service";
import { getSession } from "@/lib/auth-server";
import { failureOf, isRetryable } from "@repo/contract/failure";
import type { LayoutTarget } from "@repo/contract/layout/layout-schema";
import { isWorkspacePluginId } from "@repo/contract/plugin/workspace-plugin-schema";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { createRouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { defaultShouldDehydrateQuery, dehydrate, hashKey } from "@tanstack/react-query";

import type { QueryExecuteOptions, QueryKey } from "@tanstack/react-query";
import { HydrateQueries } from "./hydrate-queries";
import { createQueryClient } from "./query-client";

// The query client stamps a settled read with `Date.now()`, and a prerender refuses the clock.
// Signed out, a read fails without any I/O, so it would settle inside the prerender.
const createContext = cache(async () => {
  await io();
  return createORPCContext({
    headers: new Headers(await headers()),
    // The page's gate already resolved it (cached): no second session lookup per render.
    session: await getSession(),
  });
});

const getQueryClient = cache(() => createQueryClient("server"));

/**
 * In-process, so SSR never fetches from itself. A page passes the same `workspace` input its client
 * components read with, so the browser finds the prefetched queries.
 */
export const orpc = createTanstackQueryUtils(
  // Not `context: createContext`: each call gets a fresh context object, and `cache` keys objects
  // by identity, so every call would miss and resolve the viewer again.
  createRouterClient(appRouter, { context: () => createContext() }),
);

/**
 * `queries` limits it to those: a boundary that awaited its own reads would otherwise also carry
 * the page's pending ones, whose "Not found" would reject in the stream as a render error.
 */
export const HydrateClient = ({
  children,
  queries,
}: {
  children: React.ReactNode;
  queries?: readonly QueryKey[];
}) => {
  const only = queries ? new Set(queries.map((key) => hashKey(key))) : null;
  const state = dehydrate(
    getQueryClient(),
    only
      ? {
          shouldDehydrateQuery: (query) =>
            only.has(query.queryHash) && defaultShouldDehydrateQuery(query),
        }
      : undefined,
  );
  return <HydrateQueries state={state}>{children}</HydrateQueries>;
};

const settled = async (pending: Promise<unknown>): Promise<void> => {
  try {
    await pending;
  } catch {
    // Not dehydrated: the browser's read asks again.
  }
};

/** `HydrateClient` hands it over pending or settled. */
export const prefetch = <TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey>,
) => {
  void settled(getQueryClient().query(queryOptions));
};

/** Settled, so server and browser render the same thing. Never throws. */
export const prefetchSettled = <TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey>,
) => settled(getQueryClient().query(queryOptions));

export const fetchQuery = <TQueryFnData, TError, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TQueryFnData, TQueryFnData, TQueryKey>,
): Promise<TQueryFnData> => getQueryClient().query(queryOptions);

/**
 * A page's primary read. A final failure (missing, forbidden, blocked, a malformed link) comes back
 * `unavailable`, so the page renders it on the server with its message, instead of throwing it to
 * a boundary that redacts it and offers a futile Try again. A failure worth retrying throws.
 */
export const fetchRead = async <TQueryFnData, TError, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TQueryFnData, TQueryFnData, TQueryKey>,
): Promise<Extract<ReadState<TQueryFnData>, { kind: "ready" | "unavailable" }>> => {
  try {
    return { data: await getQueryClient().query(queryOptions), kind: "ready" };
  } catch (error) {
    const failure = failureOf(error);
    if (isRetryable(failure)) {
      throw error;
    }
    return { failure, kind: "unavailable" };
  }
};

/**
 * Also settles each workspace plugin section's `plugins.get` (a suspending read), so the server
 * draws those sections as the browser hydrates them. Never throws.
 */
export const prefetchLayoutSettled = async (
  input: LayoutTarget & { workspace: string },
): Promise<QueryKey[]> => {
  const layout = orpc.layouts.get.queryOptions({ input });
  let pluginIds: string[] = [];
  try {
    const resolved = await getQueryClient().query(layout);
    pluginIds = resolved.layout.slots.flatMap((slot) =>
      slot.sections.flatMap(({ pluginId }) => (isWorkspacePluginId(pluginId) ? [pluginId] : [])),
    );
  } catch {
    // Not dehydrated: the browser reads the layout, and its plugins, again.
  }
  const plugins = [...new Set(pluginIds)].map((pluginId) =>
    orpc.plugins.get.queryOptions({ input: { pluginId, workspace: input.workspace } }),
  );
  await Promise.all(plugins.map((plugin) => prefetchSettled(plugin)));
  return [layout.queryKey, ...plugins.map((plugin) => plugin.queryKey)];
};
