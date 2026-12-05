"use client";

import { useEffect, useState } from "react";

/**
 * One abortable run at a time. `start` answers null while one is going (until it settles, even
 * once stopped), and otherwise what its run answers; the slot frees however the run settles.
 * `stop` aborts the run going and answers whether there was one.
 */
export const abortableRun = () => {
  let going: AbortController | null = null;

  return {
    start: async <T>(run: (signal: AbortSignal) => Promise<T>) => {
      if (going !== null) {
        return null;
      }

      const controller = new AbortController();
      going = controller;

      try {
        return await run(controller.signal);
      } finally {
        going = null;
      }
    },
    stop: () => {
      if (going === null) {
        return false;
      }

      going.abort();

      return true;
    },
  };
};

/** `abortableRun` for a component: leaving the page stops the run going. */
export const useAbortableRun = () => {
  // oxlint-disable-next-line react/hook-use-state -- made once for the component's life: nothing sets it
  const [runs] = useState(abortableRun);

  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the run under way (its AbortController): leaving the page stops it, which only a cleanup sees
  useEffect(
    () => () => {
      runs.stop();
    },
    [runs],
  );

  return runs;
};
