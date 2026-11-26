"use client";

import { useSyncExternalStore } from "react";

const DESKTOP_QUERY = "(min-width: 768px)";

/** Whether the screen is `md` or wider now, for a handler; render reads `useIsDesktop`. */
export const isDesktopNow = () => window.matchMedia(DESKTOP_QUERY).matches;

const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);

  return () => {
    query.removeEventListener("change", onChange);
  };
};

/** The server renders as desktop; what a phone mustn't show, CSS hides below `md`. */
export const useIsDesktop = () => useSyncExternalStore(subscribe, isDesktopNow, () => true);
