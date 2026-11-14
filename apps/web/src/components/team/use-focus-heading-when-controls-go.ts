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
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- DOM focus, which would drop to the body: the controls go when any read says the viewer's role changed, a background one included, so no handler is there to move it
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
const focusHeadingIfDropped = async (headingRef: HeadingRef) => {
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
