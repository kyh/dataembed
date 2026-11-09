"use client";

import type { ReactNode } from "react";
import { hydrate, HydrationBoundary, useQueryClient } from "@tanstack/react-query";
import type { DehydratedState, QueryClient } from "@tanstack/react-query";

/**
 * `HydrationBoundary` skips a query that already exists while pending (the sidebar reads some of
 * the page's keys first), so:
 * - an unsubscribed placeholder is dropped, else SSR reads it through the browser link and fails;
 * - an in-flight query takes the server's data if arrived, so hydration matches the HTML;
 * - an unwatched failure is dropped, else a suspense read rethrows it before `HydrationBoundary`
 *   updates existing queries (after render).
 * Idempotent, so it runs during render, before the children read the cache.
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
