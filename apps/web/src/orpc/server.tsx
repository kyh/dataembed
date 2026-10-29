import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { appRouter, createORPCContext } from "@repo/service";
import { WORKSPACE_HEADER } from "@repo/contract/workspace/workspace-schema";
import { missingMessage } from "@/components/app/route-error-kind";
import { getSession } from "@/lib/auth-server";
import { ORPCError } from "@orpc/client";
import { createRouterClient } from "@orpc/server";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { defaultShouldDehydrateQuery, dehydrate, hashKey } from "@tanstack/react-query";

import type { QueryExecuteOptions, QueryKey } from "@tanstack/react-query";
import { HydrateQueries } from "./hydrate-queries";
import { createQueryClient } from "./query-client";

/**
 * Wraps `createORPCContext` and provides the required context when a React Server Component
 * calls a procedure: as the viewer, in `workspace` (the page's URL names it) or in none. The
 * workspace comes from the URL alone, never from a header the request itself sent.
 */
const createContext = cache(async (workspace: string | null) => {
  const requestHeaders = new Headers(await headers());
  requestHeaders.delete(WORKSPACE_HEADER);
  if (workspace !== null) {
    requestHeaders.set(WORKSPACE_HEADER, workspace);
  }
  return createORPCContext({
    headers: requestHeaders,
    // Pages call getSession() to gate the route before they prefetch. Reuse that cached result —
    // resolving it again here would be a second session lookup per render.
    session: await getSession(),
  });
});

const getQueryClient = cache(() => createQueryClient("server"));

// Calls procedures in-process, with no HTTP round trip — so SSR never asks the server to fetch
// from itself.
const utilsIn = (workspace: string | null) =>
  createTanstackQueryUtils(
    createRouterClient(appRouter, { context: () => createContext(workspace) }),
  );

/** Procedures outside any workspace: the person's workspaces, an invitation sent to them. */
export const orpc = utilsIn(null);

/** Procedures in the workspace a page's URL names (its `[workspace]` segment). */
export const orpcIn = cache((workspace: string) => utilsIn(workspace));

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
