"use client";

import { useState, useSyncExternalStore } from "react";

const draftKey = (workspace: string) => `dataembed:sql-draft:${workspace}`;

// Storage can throw (blocked site data, a private window): a draft is a convenience, so it is
// simply not kept then.
const readDraft = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeDraft = (key: string, text: string) => {
  try {
    localStorage.setItem(key, text);
  } catch {
    // Not kept: see readDraft.
  }
};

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
    () => readDraft(key),
    () => null,
  );
  const [typed, setTyped] = useState<string | null>(null);
  const setSql = (text: string) => {
    setTyped(text);
    writeDraft(key, text);
  };
  return { setSql, sql: typed ?? stored ?? "" };
};
