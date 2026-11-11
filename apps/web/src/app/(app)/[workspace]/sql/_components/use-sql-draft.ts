"use client";

import { useState, useSyncExternalStore } from "react";
import { readStored, writeStored } from "@repo/ui/lib/stored";

const draftKey = (workspace: string) => `dataembed:sql-draft:${workspace}`;

// The stored draft is read once, at hydration: after that the typed text is the one shown.
const subscribeNever = () => () => {
  // Nothing was subscribed.
};

/**
 * The console's query text, kept in this browser per workspace so it survives leaving the page.
 * The server renders it empty; the stored draft shows once hydrated.
 */
export const useSqlDraft = (workspace: string) => {
  const key = draftKey(workspace);
  const stored = useSyncExternalStore(
    subscribeNever,
    () => readStored(key),
    () => null,
  );
  const [typed, setTyped] = useState<string | null>(null);
  const setSql = (text: string) => {
    setTyped(text);
    writeStored(key, text);
  };
  return { setSql, sql: typed ?? stored ?? "" };
};
