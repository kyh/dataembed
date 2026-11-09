import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { appRouter, createORPCContext } from "@repo/service";
import { missingMessage } from "@/components/app/route-error-kind";
import { getSession } from "@/lib/auth-server";
import type { LayoutTarget } from "@repo/contract/layout/layout-schema";
import { isWorkspacePluginId } from "@repo/contract/plugin/workspace-plugin-schema";
import { ORPCError } from "@orpc/client";
import { createRouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { defaultShouldDehydrateQuery, dehydrate, hashKey } from "@tanstack/react-query";

import type { QueryExecuteOptions, QueryKey } from "@tanstack/react-query";
import { HydrateQueries } from "./hydrate-queries";
import { createQueryClient } from "./query-client";

const createContext = cache(async () =>
  createORPCContext({
    headers: new Headers(await headers()),
    // The page's gate already resolved it (cached): no second session lookup per render.
    session: await getSession(),
  }),
);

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

/** BAD_REQUEST too: a malformed id or slug is as missing as an unknown one. */
const MISSING_CODES: ReadonlySet<string> = new Set(["BAD_REQUEST", "NOT_FOUND"]);

export type Fetched<TData> = { data: TData; missing?: never } | { data?: never; missing: string };

/**
 * A page's primary read: missing comes back as `{ missing }` so the page renders not-found on the
 * server instead of handing the client a query that throws during SSR.
 */
export const fetchOrMissing = async <TQueryFnData, TError, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TQueryFnData, TQueryFnData, TQueryKey>,
): Promise<Fetched<TQueryFnData>> => {
  try {
    return { data: await getQueryClient().query(queryOptions) };
  } catch (error) {
    if (error instanceof ORPCError && MISSING_CODES.has(error.code)) {
      return { missing: missingMessage(error) };
    }
    throw error;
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
