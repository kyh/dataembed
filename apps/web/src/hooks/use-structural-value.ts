"use client";

import { useState } from "react";

/**
 * `value`, keeping the previous reference while it is structurally (JSON) equal. Refetches hand
 * back equal-but-new arrays; this keeps memoized work keyed on them (grid columns) from re-running.
 */
export const useStructuralValue = <T>(value: T): T => {
  const json = JSON.stringify(value);
  const [stable, setStable] = useState({ json, value });
  if (stable.json !== json) {
    // Adjusting state while rendering (React's "previous render" pattern), not in an effect.
    setStable({ json, value });
    return value;
  }
  return stable.value;
};
