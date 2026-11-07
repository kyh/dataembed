"use client";

import { useSyncExternalStore } from "react";

/**
 * Which layout editor is in edit mode: one at a time across the app, though the sidebar and the
 * page each have their own, so only one toolbar, one Save and one Escape handler are ever live. A
 * tiny external store, like the side panel's, so the sidebar's editor and the page's share it
 * without a provider around both. An editor claims edit mode when it starts, and again when its
 * page shows with a draft; it releases it when it stops, hides or unmounts. While another holds
 * it, Customize is disabled and a draft waits.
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

/** Takes edit mode for `editor` unless another editor holds it; whether `editor` now holds it. */
export const claimEditMode = (editor: string) => {
  if (holder !== null && holder !== editor) {
    return false;
  }
  holder = editor;
  notify();
  return true;
};

/** Gives edit mode back, when `editor` holds it. */
export const releaseEditMode = (editor: string) => {
  if (holder === editor) {
    holder = null;
    notify();
  }
};

const getSnapshot = () => holder;

// Nothing edits on the server: edit mode starts with a click.
const getServerSnapshot = () => null;

/** The editor in edit mode, or null. */
export const useEditModeHolder = () =>
  useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
