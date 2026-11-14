import { useDebouncer } from "@tanstack/react-pacer";
import * as React from "react";

/** An edit shown but not yet sent. */
type Pending<T> = { kind: "idle" } | { kind: "pending"; value: T };

const IDLE: Pending<never> = { kind: "idle" };

export interface BufferedValue<T> {
  /** Sends `next` at once (a pick, a row added): what was held goes with it or not at all. */
  commit: (next: T) => void;
  /** Sends what is held now (a menu closing). */
  flush: () => void;
  /** Shows `next` at once and sends it once input pauses (typing). */
  input: (next: T) => void;
  /** The held edit while there is one, else the caller's value. */
  value: T;
}

/**
 * `value` with typing held back until it pauses for `delayMs`, then sent once: last write wins.
 * What is held is sent on unmount too, so no edit is dropped.
 */
export const useBufferedValue = <T>(
  value: T,
  onChange: (next: T) => void,
  delayMs: number,
): BufferedValue<T> => {
  const [pending, setPending] = React.useState<Pending<T>>(IDLE);
  const send = (next: T) => {
    onChange(next);
    // After `onChange`, so a controlled input never shows the old value in between.
    setPending(IDLE);
  };
  const debouncer = useDebouncer(send, {
    onUnmount: (held) => held.flush(),
    wait: delayMs,
  });
  return {
    commit: (next) => {
      debouncer.cancel();
      send(next);
    },
    flush: debouncer.flush,
    input: (next) => {
      setPending({ kind: "pending", value: next });
      debouncer.maybeExecute(next);
    },
    value: pending.kind === "pending" ? pending.value : value,
  };
};
