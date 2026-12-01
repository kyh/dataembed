import "server-only";

import { createRouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { failureOf, isRetryable } from "@repo/contract/failure";
import type { LayoutTarget } from "@repo/contract/layout/layout-schema";
import { isWorkspacePluginId } from "@repo/contract/plugin/workspace-plugin-schema";
import type { ReadState } from "@repo/plugin-sdk/read-state";
import { appRouter, createORPCContext } from "@repo/service";
import { defaultShouldDehydrateQuery, dehydrate, hashKey } from "@tanstack/react-query";
import type { QueryExecuteOptions, QueryKey } from "@tanstack/react-query";
import { io } from "next/cache";
import { headers } from "next/headers";
import { cache } from "react";

import { getSession } from "#/auth/auth-server.ts";

import { HydrateQueries } from "./hydrate-queries.tsx";
import { createQueryClient } from "./query-client.ts";

const createContext = cache(async () => {
  await io();

  return await createORPCContext({
    headers: new Headers(await headers()),
    session: await getSession(),
  });
});

const getQueryClient = cache(() => createQueryClient("server"));

/**
 * In-process, so SSR never fetches from itself. A page passes the same `workspace` input its client
 * components read with, so the browser finds the prefetched queries.
 */
export const orpc = createTanstackQueryUtils(
  createRouterClient(appRouter, { context: async () => await createContext() }),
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

const settled = async (pending: Promise<unknown>) => {
  await pending.catch(() => null);
};

/** `HydrateClient` hands it over pending or settled. */
export const prefetch = <TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey>,
) => {
  void settled(getQueryClient().query(queryOptions));
};

/** Settled, so server and browser render the same thing. Never throws. */
export const prefetchSettled = async <TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey>,
) => {
  await settled(getQueryClient().query(queryOptions));
};

export const fetchQuery = async <TQueryFnData, TError, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TQueryFnData, TQueryFnData, TQueryKey>,
) => await getQueryClient().query(queryOptions);

/**
 * A page's primary read. A final failure (missing, forbidden, blocked, a malformed link) comes back
 * `unavailable`, so the page renders it on the server with its message, instead of throwing it to
 * a boundary that redacts it and offers a futile Try again. A failure worth retrying throws.
 */
export const fetchRead = async <TQueryFnData, TError, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TQueryFnData, TQueryFnData, TQueryKey>,
) => {
  try {
    return { data: await getQueryClient().query(queryOptions), kind: "ready" } satisfies Extract<
      ReadState<TQueryFnData>,
      { kind: "ready" | "unavailable" }
    >;
  } catch (error) {
    const failure = failureOf(error);

    if (isRetryable(failure)) {
      throw error;
    }

    return { failure, kind: "unavailable" } satisfies Extract<
      ReadState<TQueryFnData>,
      { kind: "ready" | "unavailable" }
    >;
  }
};

/**
 * Also settles each workspace plugin section's `plugins.get` (a suspending read), so the server
 * draws those sections as the browser hydrates them. Never throws.
 */
export const prefetchLayoutSettled = async (input: LayoutTarget & { workspace: string }) => {
  const layout = orpc.layouts.get.queryOptions({ input });

  const resolved = await getQueryClient()
    .query(layout)
    .catch(() => null);

  const pluginIds =
    resolved?.layout.places.flatMap((place) =>
      place.sections.flatMap(({ pluginId }) => (isWorkspacePluginId(pluginId) ? [pluginId] : [])),
    ) ?? [];

  const plugins = [...new Set(pluginIds)].map((pluginId) =>
    orpc.plugins.get.queryOptions({ input: { pluginId, workspace: input.workspace } }),
  );

  await Promise.all(
    plugins.map(async (plugin) => {
      await prefetchSettled(plugin);
    }),
  );

  return [layout.queryKey, ...plugins.map((plugin) => plugin.queryKey)];
};
