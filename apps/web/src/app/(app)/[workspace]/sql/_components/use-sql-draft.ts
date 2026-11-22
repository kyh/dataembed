"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { readStored, writeStored } from "@repo/ui/lib/stored";
import { useState } from "react";

const draftKey = (workspace: string) => `dataembed:sql-draft:${workspace}`;

/**
 * The console's query text, kept in this browser per workspace so it survives leaving the page.
 * Not a lazy initial state: Run's `disabled` hangs on the text, and React doesn't fix an attribute
 * it hydrated wrong. So it's empty until hydrated, as on the server, then read from storage until
 * the person types. The editor loads in the browser alone, so it opens on the stored text.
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
