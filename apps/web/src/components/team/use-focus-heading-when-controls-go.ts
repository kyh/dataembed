"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

/**
 * A team page whose controls go once the viewer may no longer use them (a refused change re-read
 * their role): if focus was on one of them, the browser drops it on the page body. While
 * `hasControls` turns false, this moves it to the page's heading (`headingRef`) instead.
 */
export const useFocusHeadingWhenControlsGo = (
  headingRef: RefObject<HTMLElement | null>,
  hasControls: boolean,
) => {
  const had = useRef(hasControls);
  useEffect(() => {
    const focused = document.activeElement;
    if (had.current && !hasControls && (focused === null || focused === document.body)) {
      headingRef.current?.focus();
    }
    had.current = hasControls;
  }, [headingRef, hasControls]);
};
