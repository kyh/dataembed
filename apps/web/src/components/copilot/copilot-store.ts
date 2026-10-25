"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether the copilot dock is open. A tiny external store rather than React context, so the
 * header toggle (inside each page) and the dock (beside the page, in the app shell) share it
 * without a provider around both. The choice is remembered per browser, on desktop only: on a
 * small screen the copilot is a full-screen sheet, and reopening it on every load would cover
 * the page.
 */

const STORAGE_KEY = "dataembed:copilot-open";

/** Where the copilot docks beside the page; below it, it's a sheet over the page. */
export const DESKTOP_QUERY = "(min-width: 768px)";

const isDesktop = () => window.matchMedia(DESKTOP_QUERY).matches;

type Listener = () => void;

const listeners = new Set<Listener>();
let open: boolean | null = null;

const readStored = () => {
  if (!isDesktop()) {
    return false;
  }
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
};

const getSnapshot = () => {
  open ??= readStored();
  return open;
};

// The server never renders the dock open: it can't know the stored choice.
const getServerSnapshot = () => false;

const subscribe = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const setCopilotOpen = (next: boolean) => {
  open = next;
  // A sheet opened on a phone is for now; only the desktop dock's state is worth restoring.
  if (isDesktop()) {
    try {
      window.localStorage.setItem(STORAGE_KEY, String(next));
    } catch {
      // Storage can be unavailable (private mode); the choice then lasts for this page only.
    }
  }
  for (const listener of listeners) {
    listener();
  }
};

export const toggleCopilot = () => setCopilotOpen(!getSnapshot());

export const useCopilotOpen = () => useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
