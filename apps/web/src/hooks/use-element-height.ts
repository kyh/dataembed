"use client";

import { useEffect, useRef, useState } from "react";

/** Measures an element's height so a grid can fill whatever space the page leaves it. */
export const useElementHeight = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(480);
  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setHeight(Math.max(240, Math.floor(entry.contentRect.height)));
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { height, ref };
};
