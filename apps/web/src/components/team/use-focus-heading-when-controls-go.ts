"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

/** A team page's heading: where focus goes when the control that had it is gone. */
export type HeadingRef = RefObject<HTMLElement | null>;

/** Focus was dropped on the page body (or nowhere): the control that had it is gone. */
const focusDropped = () =>
  document.activeElement === null || document.activeElement === document.body;

/**
 * A team page whose controls go once the viewer may no longer use them (a refused change re-read
 * their role): if focus was on one of them, the browser drops it on the page body. While
 * `hasControls` turns false, this moves it to the page's heading (`headingRef`) instead.
 */
export const useFocusHeadingWhenControlsGo = (headingRef: HeadingRef, hasControls: boolean) => {
  const had = useRef(hasControls);
  useEffect(() => {
    if (had.current && !hasControls && focusDropped()) {
      headingRef.current?.focus();
    }
    had.current = hasControls;
  }, [headingRef, hasControls]);
};

/**
 * After a refused change's re-read settled (its invalidations, `settleTeamChange`), moves focus
 * the page dropped to its heading: the control that had it went or was disabled, though the viewer
 * may still manage the page (a member made an owner meanwhile can't be changed by an admin; a
 * demoted second owner's delete dialog closes). Waits a task first: react-query hands the new
 * data to the page on the next one, and React renders it before that ends.
 */
export const focusHeadingIfDropped = async (headingRef: HeadingRef) => {
  // oxlint-disable-next-line promise/avoid-new -- a timer, which has no promise form in the browser
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  if (focusDropped()) {
    headingRef.current?.focus();
  }
};
