"use client";

import { noop } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

/** Measures an element's height so a grid can fill whatever space the page leaves it. */
export const useElementHeight = () => {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(480);
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- a ResizeObserver on the element: its height is the browser's layout to tell
  useEffect(() => {
    const element = ref.current;

    if (!element) {
      return noop;
    }

    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setHeight(Math.max(240, Math.floor(entry.contentRect.height)));
      }
    });

    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, []);

  return { height, ref };
};
