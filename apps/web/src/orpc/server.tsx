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

/**
 * Wraps `createORPCContext` and provides the required context when a React Server Component
 * calls a procedure: as the viewer, once per request.
 */
const createContext = cache(async () =>
  createORPCContext({
    headers: new Headers(await headers()),
    // Pages call getSession() to gate the route before they prefetch. Reuse that cached result —
    // resolving it again here would be a second session lookup per render.
    session: await getSession(),
  }),
);

const getQueryClient = cache(() => createQueryClient("server"));

/**
 * Calls procedures in-process, with no HTTP round trip — so SSR never asks the server to fetch
 * from itself. A page passes its URL's workspace (`[workspace]`) as each call's `workspace`, the
 * same input its client components read with, so the browser finds the prefetched queries.
 */
export const orpc = createTanstackQueryUtils(
  // Not `context: createContext`: oRPC passes each call a fresh client context, and React's
  // `cache` keys an object argument by identity, so every call would miss and resolve the viewer
  // and their membership again.
  createRouterClient(appRouter, { context: () => createContext() }),
);

/**
 * Hands the client components below this request's prefetched queries. `queries` limits it to
 * those, once settled: a boundary that awaited its own reads (the sidebar) would otherwise also
 * carry the page's reads, the pending ones among them, whose failures — a "Not found" the page
 * renders itself — would then reject inside the stream and be logged as render errors.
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

/**
 * Waits for a query to settle, whatever its outcome: a failed query isn't dehydrated, and the
 * browser asks again.
 */
const settled = async (pending: Promise<unknown>): Promise<void> => {
  try {
    await pending;
  } catch {
    // Not dehydrated: the browser's read asks again.
  }
};

/** Starts a query in this request's cache; `HydrateClient` hands it over pending or settled. */
export const prefetch = <TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey>,
) => {
  void settled(getQueryClient().query(queryOptions));
};

/**
 * Waits for a query to settle in this request's cache, so `HydrateClient` hands over its data and
 * the server and the browser render the same thing. Never throws: a failed query isn't
 * dehydrated, and the browser asks again.
 */
export const prefetchSettled = <TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey>,
) => settled(getQueryClient().query(queryOptions));

/** Fetches a query into this request's cache and returns its data; throws what the call throws. */
export const fetchQuery = <TQueryFnData, TError, TQueryKey extends QueryKey>(
  queryOptions: QueryExecuteOptions<TQueryFnData, TError, TQueryFnData, TQueryFnData, TQueryKey>,
): Promise<TQueryFnData> => getQueryClient().query(queryOptions);

/** The answers that mean "there is no such thing here": an unknown id or slug, or a malformed one. */
const MISSING_CODES: ReadonlySet<string> = new Set(["BAD_REQUEST", "NOT_FOUND"]);

export type Fetched<TData> = { data: TData; missing?: never } | { data?: never; missing: string };

/**
 * Fetches a page's primary read. An unknown id or slug comes back as `{ missing: message }`, so the
 * page renders its not-found state on the server instead of handing the client view a query that
 * throws during SSR. Any other failure is rethrown, for the route's error boundary.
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
 * Settles a page's layout (`layouts.get`) and the plugin each of its workspace plugins' sections
 * reads as it renders (`plugins.get`, a suspending read), so the server draws those sections as
 * the browser hydrates them. Never throws, like `prefetchSettled`. Returns the queries' keys, for
 * a `HydrateClient` that hands over only some.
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
