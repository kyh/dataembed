"use client";

import type { ReactNode } from "react";
import { hydrate, HydrationBoundary, useQueryClient } from "@tanstack/react-query";
import type { DehydratedState, QueryClient } from "@tanstack/react-query";

/**
 * Hands the page its prefetched data even when a component outside the page rendered the same
 * key first (the sidebar reads `objects.list` and `workspace.get`). `HydrationBoundary` skips a
 * query that already exists while it is pending, so the page would otherwise read something else:
 *
 * - A placeholder (pending, never fetched, nobody subscribed — on the server nothing ever
 *   subscribes) is dropped, so the prefetched state and its promise hydrate as new. Without this
 *   the server render would read it again through the browser link, which fails on the server.
 * - A query another component is already fetching gets the server's data if it has arrived, so
 *   the hydrating render shows what the server rendered rather than a newer answer that would
 *   no longer match the HTML.
 * - A failed query nobody is watching (a "Not found" from before the object was created, a
 *   transient error) is dropped, so the server's fresh prefetch hydrates in its place. Left in
 *   the cache, a suspense read would throw the old error again before `HydrationBoundary` got
 *   to it (it updates existing queries only after render).
 *
 * Successful queries are left to `HydrationBoundary`. Idempotent, so it runs during render, as
 * `HydrationBoundary` hydrates new queries: before the children read the cache.
 */
export const adoptPrefetched = (queryClient: QueryClient, state: DehydratedState) => {
  const cache = queryClient.getQueryCache();
  const inFlight: DehydratedState["queries"] = [];
  for (const dehydrated of state.queries) {
    const existing = cache.get(dehydrated.queryHash);
    if (existing?.state.status === "error" && existing.getObserversCount() === 0) {
      cache.remove(existing);
      continue;
    }
    if (existing?.state.status !== "pending") {
      continue;
    }
    if (existing.state.fetchStatus === "idle" && existing.getObserversCount() === 0) {
      cache.remove(existing);
    } else {
      inFlight.push(dehydrated);
    }
  }
  if (inFlight.length > 0) {
    // Sets the data only when the prefetch has already resolved; otherwise a no-op.
    hydrate(queryClient, { mutations: [], queries: inFlight });
  }
};

export const HydrateQueries = ({
  children,
  state,
}: {
  children: ReactNode;
  state: DehydratedState;
}) => {
  adoptPrefetched(useQueryClient(), state);
  return <HydrationBoundary state={state}>{children}</HydrationBoundary>;
};
