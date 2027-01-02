"use client";

import { useCallback, useState } from "react";

/** An element's inner size, kept as it changes; null until the browser has laid it out. */
export const useElementSize = () => {
  const [size, setSize] = useState<{ height: number; width: number } | null>(null);

  const ref = useCallback((element: HTMLElement | null) => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        const { height, width } = entry.contentRect;
        setSize({ height: Math.floor(height), width: Math.floor(width) });
      }
    });

    if (element) {
      observer.observe(element);
    }

    return () => {
      observer.disconnect();
    };
  }, []);

  return { ref, size };
};
