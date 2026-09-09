import * as React from "react";

/**
 * @see https://github.com/radix-ui/primitives/blob/main/packages/react/compose-refs/src/composeRefs.tsx
 */
type PossibleRef<T> = React.Ref<T> | undefined;

/**
 * Set a given ref to a given value
 * This utility takes care of different types of refs: callback refs and RefObject(s)
 */
const isCallbackRef = <T,>(
  ref: React.RefCallback<T> | React.RefObject<T | null>,
): ref is React.RefCallback<T> => typeof ref === "function";

const setRef = <T,>(ref: PossibleRef<T>, value: T) => {
  if (ref === null || ref === undefined) {
    return;
  }
  if (isCallbackRef(ref)) {
    ref(value);
  } else {
    ref.current = value;
  }
};

/**
 * A utility to compose multiple refs together
 * Accepts callback refs and RefObject(s)
 */
export const composeRefs =
  <T,>(...refs: PossibleRef<T>[]) =>
  (node: T) => {
    for (const ref of refs) {
      setRef(ref, node);
    }
  };

/**
 * A custom hook that composes two refs
 * Accepts callback refs and RefObject(s)
 */
export const useComposedRefs = <T,>(refA: PossibleRef<T>, refB: PossibleRef<T>) =>
  React.useCallback(
    (node: T) => {
      setRef(refA, node);
      setRef(refB, node);
    },
    [refA, refB],
  );
