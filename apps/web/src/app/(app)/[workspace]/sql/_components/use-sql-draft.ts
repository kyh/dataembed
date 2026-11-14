"use client";

import { useState } from "react";
import { useIsHydrated } from "@base-ui/utils/hydration";
import { readStored, writeStored } from "@repo/ui/lib/stored";

const draftKey = (workspace: string) => `dataembed:sql-draft:${workspace}`;

/**
 * Puts the stored draft in the editor before first paint on a full load, so the page doesn't paint
 * it empty and then grow it. The editor's text alone: React doesn't compare a textarea's value
 * when hydrating.
 */
export const draftScript = (workspace: string, editorId: string) =>
  `try{var e=document.getElementById(${JSON.stringify(editorId)}),d=localStorage.getItem(${JSON.stringify(draftKey(workspace))});if(e&&d)e.value=d}catch{}`;

/**
 * The console's query text, kept in this browser per workspace so it survives leaving the page.
 * Not a lazy initial state: Run's `disabled` hangs on the text, and React doesn't fix an attribute
 * it hydrated wrong. So it's empty until hydrated, as on the server (`draftScript` shows the text
 * meanwhile), then read from storage until the person types.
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
