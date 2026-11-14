import { useStableCallback } from "@base-ui/utils/useStableCallback";
import * as React from "react";

/** An edit shown but not yet sent. */
export type Pending<T> = { kind: "idle" } | { kind: "pending"; value: T };

const IDLE: Pending<never> = { kind: "idle" };

interface ValueBufferOptions<T> {
  delayMs: number;
  send: (value: T) => void;
  show: (pending: Pending<T>) => void;
}

/**
 * Holds the latest `input` until it pauses for `delayMs` or a `flush`, then sends it once; `commit`
 * sends its own value at once, dropping what was held. Last write wins, for at most `delayMs`.
 */
export const createValueBuffer = <T>({ delayMs, send, show }: ValueBufferOptions<T>) => {
  let pending: Pending<T> = IDLE;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const settle = (value: T) => {
    clearTimeout(timer);
    pending = IDLE;
    try {
      send(value);
    } finally {
      // After `send`, so a controlled input never shows the old value in between.
      show(IDLE);
    }
  };

  const flush = () => {
    if (pending.kind === "pending") {
      settle(pending.value);
    }
  };

  return {
    commit: settle,
    flush,
    input: (value: T) => {
      pending = { kind: "pending", value };
      show(pending);
      clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
  };
};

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

/** `value` with typing held back; what is held is sent on unmount too, so no edit is dropped. */
export const useBufferedValue = <T>(
  value: T,
  onChange: (next: T) => void,
  delayMs: number,
): BufferedValue<T> => {
  const [pending, setPending] = React.useState<Pending<T>>(IDLE);
  const send = useStableCallback(onChange);
  // oxlint-disable-next-line react/hook-use-state -- made once for the component's life: nothing sets it
  const [buffer] = React.useState(() => createValueBuffer<T>({ delayMs, send, show: setPending }));
  // oxlint-disable-next-line dataembed/no-unexplained-effect -- the buffer's timer and the edit it holds back: an unmount sends it, which only a cleanup sees
  React.useEffect(() => buffer.flush, [buffer]);
  return {
    commit: buffer.commit,
    flush: buffer.flush,
    input: buffer.input,
    value: pending.kind === "pending" ? pending.value : value,
  };
};
