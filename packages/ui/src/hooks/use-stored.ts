"use client";

import { useSyncExternalStore } from "react";

import type { StoredValue } from "../lib/stored.ts";

/** A browser-kept value: its `onServer` while the server renders and the page hydrates, then its own. */
export const useStored = <T>(value: StoredValue<T>) =>
  useSyncExternalStore(value.subscribe, value.get, () => value.onServer);
