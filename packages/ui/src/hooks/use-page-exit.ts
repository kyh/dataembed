"use client";

import { useEffect, useEffectEvent } from "react";

/**
 * Calls `onExit` when the page may be going, until the function it returns is called: on being
 * hidden, the last event a page can count on (a phone can drop a hidden page without another), and
 * on `pagehide`, for a browser that unloads a page it didn't report hidden first. An exit often
 * fires both and a hidden page can come back, so `onExit` has to bear running twice, and on a page
 * that lives on. What it starts has to happen at once: no timer or answer is sure to follow.
 *
 * `first` runs it before the listeners without it, for what they have to see.
 */
export const onPageExit = (onExit: () => void, { first = false } = {}) => {
  const onPageHide = () => onExit();
  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      onExit();
    }
  };
  // At the event's own target, capturing listeners run before the others.
  const options = { capture: first };
  window.addEventListener("pagehide", onPageHide, options);
  document.addEventListener("visibilitychange", onVisibilityChange, options);
  return () => {
    window.removeEventListener("pagehide", onPageHide, options);
    document.removeEventListener("visibilitychange", onVisibilityChange, options);
  };
};

/** `onPageExit` for as long as a component is mounted. */
export const usePageExit = (onExit: () => void, { first = false } = {}) => {
  const exit = useEffectEvent(onExit);

  useEffect(() => onPageExit(() => exit(), { first }), [first]);
};
