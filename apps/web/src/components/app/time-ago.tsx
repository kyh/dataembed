"use client";

import { useSyncExternalStore } from "react";

import { formatDateTime, formatRelative } from "@/lib/format";

const TICK_MS = 30_000;

let now = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  if (!timer) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const notify of listeners) {
        notify();
      }
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
};

/** A shared clock ticking every 30 s; null during SSR and hydration, so both render alike. */
const useNow = () =>
  useSyncExternalStore(
    subscribe,
    () => now,
    () => null,
  );

/**
 * "5m ago", kept fresh. The server and the hydrating client render the pinned absolute time, so
 * the relative text never causes a hydration mismatch; the full time is the tooltip.
 */
export const TimeAgo = ({ className, value }: { className?: string; value: string }) => {
  const current = useNow();
  const absolute = formatDateTime(value);
  return (
    <time dateTime={value} title={absolute} className={className}>
      {current === null ? absolute : formatRelative(value, current)}
    </time>
  );
};
