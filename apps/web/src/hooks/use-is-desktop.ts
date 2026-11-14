"use client";

import { useSyncExternalStore } from "react";

/** Tailwind's `md`: from it the side panel docks and pages can be customized. */
const DESKTOP_QUERY = "(min-width: 768px)";

const isDesktop = () => window.matchMedia(DESKTOP_QUERY).matches;

const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** The server renders as desktop; what a phone mustn't show, CSS hides below `md`. */
export const useIsDesktop = () => useSyncExternalStore(subscribe, isDesktop, () => true);
