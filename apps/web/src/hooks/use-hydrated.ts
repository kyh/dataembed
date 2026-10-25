"use client";

import { useSyncExternalStore } from "react";

// The snapshot never changes after hydration, so there is nothing to listen to.
// oxlint-disable-next-line no-empty-function -- useSyncExternalStore requires an unsubscribe function; this store has nothing to unsubscribe
const unsubscribe = () => {};
const subscribe = () => unsubscribe;

/**
 * False during SSR and hydration, true after: gate output that depends on the viewer (their time
 * zone, locale, clock) on it, so the server and the hydrating client render the same thing.
 */
export const useHydrated = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
