import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { appRouter, createORPCContext } from "@repo/service";
import { missingMessage } from "@/components/app/route-error-kind";
import { getSession } from "@/lib/auth-server";
import { ORPCError } from "@orpc/client";
import { createRouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { defaultShouldDehydrateQuery, dehydrate, hashKey } from "@tanstack/react-query";

import type { FetchQueryOptions, QueryKey } from "@tanstack/react-query";
import { HydrateQueries } from "./hydrate-queries";
import { createQueryClient } from "./query-client";
import { TabWorkspace } from "./tab-workspace";

/**
 * Wraps `createORPCContext` and provides the required context when a React
 * Server Component calls a procedure.
 */
const createContext = cache(async () =>
  createORPCContext({
    headers: new Headers(await headers()),
    // Dashboard pages call getSession() to gate the route before they prefetch.
    // Reuse that cached result — resolving it again here would be a second
    // session lookup per render.
    session: await getSession(),
  }),
);

const getQueryClient = cache(() => createQueryClient("server"));

// Calls procedures in-process, with no HTTP round trip — so SSR never asks the
// server to fetch from itself.
const caller = createRouterClient(appRouter, { context: createContext });

export const orpc = createTanstackQueryUtils(caller);

/**
 * The workspace this request renders, when the person has one. `workspace.get` is cached per
 * request, and the layout's sidebar asks for it on every render anyway.
 */
const renderedWorkspaceId = async (): Promise<string | null> => {
  const session = await getSession();
  if (!session?.user) {
    return null;
  }
  try {
    const { workspace } = await getQueryClient().fetchQuery(
      orpc.workspace.get.queryOptions({ input: {} }),
    );
    return workspace.id;
  } catch {
    // The page shows the failure; there is no workspace for the tab to compare.
    return null;
  }
};

/**
 * Hands the client components below this request's prefetched queries, and tells the tab which
 * workspace they belong to (`TabWorkspace`). `queries` limits it to those, once settled: a
 * boundary that awaited its own reads (the sidebar) would otherwise also carry the page's reads,
 * the pending ones among them, whose failures — a "Not found" the page renders itself — would
 * then reject inside the stream and be logged as render errors.
 */
export const HydrateClient = async ({
  children,
  queries,
}: {
  children: React.ReactNode;
  queries?: readonly QueryKey[];
}) => {
  const workspaceId = await renderedWorkspaceId();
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
  return (
    <HydrateQueries state={state}>
      {workspaceId === null ? null : <TabWorkspace id={workspaceId} />}
      {children}
    </HydrateQueries>
  );
};

/**
 * Tells the tab which workspace this request rendered (`TabWorkspace`), for a page that returns
 * without `HydrateClient`: a not-found state. That is exactly what a stale tab gets, since the
 * server renders the workspace the person is signed in to now, where the tab's ids and slugs
 * don't exist; with this beside it, the tab reloads instead of showing "Not found".
 */
export const TabWorkspaceGate = async () => {
  const workspaceId = await renderedWorkspaceId();
  return workspaceId === null ? null : <TabWorkspace id={workspaceId} />;
};

/** Starts a query in this request's cache; `HydrateClient` hands it over pending or settled. */
export const prefetch = <TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryOptions: FetchQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
) => {
  void getQueryClient().prefetchQuery(queryOptions);
};

/**
 * Waits for a query to settle in this request's cache, so `HydrateClient` hands over its data and
 * the server and the browser render the same thing. Never throws: a failed query isn't
 * dehydrated, and the browser asks again.
 */
export const prefetchSettled = <TQueryFnData, TError, TData, TQueryKey extends QueryKey>(
  queryOptions: FetchQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
) => getQueryClient().prefetchQuery(queryOptions);

/** Fetches a query into this request's cache and returns its data; throws what the call throws. */
export const fetchQuery = <TQueryFnData, TError, TQueryKey extends QueryKey>(
  queryOptions: FetchQueryOptions<TQueryFnData, TError, TQueryFnData, TQueryKey>,
): Promise<TQueryFnData> => getQueryClient().fetchQuery(queryOptions);

/** The answers that mean "there is no such thing here": an unknown id or slug, or a malformed one. */
const MISSING_CODES: ReadonlySet<string> = new Set(["BAD_REQUEST", "NOT_FOUND"]);

export type Fetched<TData> = { data: TData; missing?: never } | { data?: never; missing: string };

/**
 * Fetches a page's primary read. An unknown id or slug comes back as `{ missing: message }`, so the
 * page renders its not-found state on the server instead of handing the client view a query that
 * throws during SSR. Any other failure is rethrown, for the route's error boundary.
 */
export const fetchOrMissing = async <TQueryFnData, TError, TQueryKey extends QueryKey>(
  queryOptions: FetchQueryOptions<TQueryFnData, TError, TQueryFnData, TQueryKey>,
): Promise<Fetched<TQueryFnData>> => {
  try {
    return { data: await getQueryClient().fetchQuery(queryOptions) };
  } catch (error) {
    if (error instanceof ORPCError && MISSING_CODES.has(error.code)) {
      return { missing: missingMessage(error) };
    }
    throw error;
  }
};
