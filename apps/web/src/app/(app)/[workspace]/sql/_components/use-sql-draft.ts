"use client";

import { useState } from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { readStored, writeStored } from "@repo/ui/lib/stored";

const draftKey = (workspace: string) => `dataembed:sql-draft:${workspace}`;

/**
 * The console's query text, kept in this browser per workspace so it survives leaving the page.
 * The server renders it empty; the stored draft shows once hydrated, until the person types.
 */
export const useSqlDraft = (workspace: string) => {
  const key = draftKey(workspace);
  const hydrated = useIsHydrated();
  const [typed, setTyped] = useState<string | null>(null);
  const setSql = (text: string) => {
    setTyped(text);
    writeStored(key, text);
  };
  return { setSql, sql: typed ?? (hydrated ? readStored(key) : null) ?? "" };
};
