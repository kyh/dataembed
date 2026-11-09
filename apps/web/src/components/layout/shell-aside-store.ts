"use client";

import { useSyncExternalStore } from "react";

/**
 * An external store, not context: the header toggle (in each page) and the panel (in the shell)
 * share it without a provider around both. Remembered on desktop only: on a small screen the panel
 * is a full-screen sheet, and reopening it on every load would cover the page.
 */

const STORAGE_KEY = "dataembed:aside-open";

/** The side panel docks and pages can be customized; below it, the panel is a sheet. */
const DESKTOP_QUERY = "(min-width: 768px)";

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

// The server never renders the panel open: it can't know the stored choice.
const getServerSnapshot = () => false;

const subscribe = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const setAsideOpen = (next: boolean) => {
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

export const toggleAside = () => setAsideOpen(!getSnapshot());

export const useAsideOpen = () => useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

const subscribeToViewport = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/** The server renders as desktop. */
export const useIsDesktop = () => useSyncExternalStore(subscribeToViewport, isDesktop, () => true);
