"use client";

import { useEffect, useState } from "react";

/** `value`, updated only after it has stopped changing for `delayMs`. */
export const useDebouncedValue = <T>(value: T, delayMs: number): T => {
  const [debounced, setDebounced] = useState(value);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the timer that holds a change back, started again by each new value
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
};
