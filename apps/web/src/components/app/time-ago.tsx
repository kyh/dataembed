"use client";

import { useSyncExternalStore } from "react";
import { formatDateForDisplay, formatPinnedDateTime } from "@repo/datagrid/lib/data-grid-values";

import { formatRelative } from "@/lib/format";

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

/** The viewer's local date and time, as the grid and record fields show them. */
const localDateTime = (value: Date | string | number) =>
  formatDateForDisplay(new Date(value).toISOString(), { withTime: true });

/**
 * "5m ago", kept fresh; past a week, the date and time. The server and the hydrating client render
 * the pinned UTC time, so the text never causes a hydration mismatch; after that it is relative,
 * or in the viewer's own zone, and the full local time is the tooltip.
 */
export const TimeAgo = ({ className, value }: { className?: string; value: string }) => {
  const current = useNow();
  if (current === null) {
    const pinned = formatPinnedDateTime(value);
    return (
      <time dateTime={value} title={pinned} className={className}>
        {pinned}
      </time>
    );
  }
  return (
    <time dateTime={value} title={localDateTime(value)} className={className}>
      {formatRelative(value, current, localDateTime)}
    </time>
  );
};
