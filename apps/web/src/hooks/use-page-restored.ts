"use client";

import { useEffect, useEffectEvent } from "react";

/**
 * Calls `onRestored` when the browser brings the page back from its back/forward cache, React
 * state and all: a page left mid-answer (for GitHub, an app or the next OAuth step) comes back
 * still in flight, its buttons locked, unless it lets go here.
 */
export const usePageRestored = (onRestored: () => void) => {
  const restored = useEffectEvent(onRestored);
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        restored();
      }
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);
};
