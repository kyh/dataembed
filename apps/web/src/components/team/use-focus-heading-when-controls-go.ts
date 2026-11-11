"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";

import { isRefusal } from "@/lib/show-error";

export type HeadingRef = RefObject<HTMLElement | null>;

const focusDropped = () =>
  document.activeElement === null || document.activeElement === document.body;

/** Controls that go with the viewer's role would drop focus on the body: it goes to the heading. */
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
 * For a control that went though the viewer may still manage the page. Waits a task first:
 * react-query hands the new data over on the next one, and React renders it before that ends.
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

/**
 * For a team write's `onSettled`, once the team was read again: a refusal because the viewer was
 * demoted or removed takes the focused control away, so focus moves to the heading.
 */
export const focusHeadingOnRefusal = (headingRef: HeadingRef, error: Error | null) => {
  if (error !== null && isRefusal(error)) {
    void focusHeadingIfDropped(headingRef);
  }
};
