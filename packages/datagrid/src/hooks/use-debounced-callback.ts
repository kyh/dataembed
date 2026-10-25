import { useValueAsRef } from "@base-ui/utils/useValueAsRef";
import * as React from "react";

/** A stable function that calls the latest `callback` once calls stop for `delay` ms. */
export const useDebouncedCallback = <TArgs extends readonly unknown[]>(
  callback: (...args: TArgs) => void,
  delay: number,
): ((...args: TArgs) => void) => {
  const callbackRef = useValueAsRef(callback);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = React.useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
  }, []);

  React.useEffect(() => cancel, [cancel]);

  return React.useCallback(
    (...args: TArgs) => {
      cancel();
      timerRef.current = setTimeout(() => callbackRef.current(...args), delay);
    },
    [callbackRef, cancel, delay],
  );
};
