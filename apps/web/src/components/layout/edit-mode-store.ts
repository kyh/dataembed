"use client";

import { useSyncExternalStore } from "react";

/**
 * One editor at a time across the app (the sidebar and the page each have one), so only one
 * toolbar and one Escape handler are live. An external store, so both share it without a provider.
 */

type Listener = () => void;

const listeners = new Set<Listener>();
let holder: string | null = null;

const notify = () => {
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Whether `editor` now holds edit mode. */
export const claimEditMode = (editor: string) => {
  if (holder !== null && holder !== editor) {
    return false;
  }
  holder = editor;
  notify();
  return true;
};

export const releaseEditMode = (editor: string) => {
  if (holder === editor) {
    holder = null;
    notify();
  }
};

const getSnapshot = () => holder;

// Nothing edits on the server: edit mode starts with a click.
const getServerSnapshot = () => null;

export const useEditModeHolder = () =>
  useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
