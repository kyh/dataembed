import { useStableCallback } from "@base-ui/utils/useStableCallback";
import { useTimeout } from "@base-ui/utils/useTimeout";
import * as React from "react";

import { usePageExit } from "@repo/ui/hooks/use-page-exit";

/**
 * A stable function that calls the latest `callback` once calls stop for `delay` ms, or at once
 * when the page may be going, before anything saving on exit looks: a value still waiting here is
 * a change nothing else knows of yet.
 */
export const useDebouncedCallback = <TArgs extends readonly unknown[]>(
  callback: (...args: TArgs) => void,
  delay: number,
): ((...args: TArgs) => void) => {
  const timeout = useTimeout();
  const latestCallback = useStableCallback(callback);
  const waiting = React.useRef<TArgs | null>(null);
  const callNow = useStableCallback(() => {
    if (waiting.current !== null) {
      const args = waiting.current;
      waiting.current = null;
      latestCallback(...args);
    }
  });
  usePageExit(callNow, { first: true });
  return React.useCallback(
    (...args: TArgs) => {
      waiting.current = args;
      timeout.start(delay, callNow);
    },
    [callNow, delay, timeout],
  );
};
