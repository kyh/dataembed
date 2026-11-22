"use client";

import { useIsHydrated } from "@base-ui/utils/hydration";
import { readStored, writeStored } from "@repo/ui/lib/stored";
import { useState } from "react";

const keyOf = (workspace: string, objectId: string) =>
  `dataembed:dismissed-jobs:${workspace}:${objectId}`;

const unstored = new Map<string, ReadonlySet<string>>();

const readDismissed = (key: string) => {
  const stored = readStored(key);

  if (stored === null) {
    return unstored.get(key) ?? new Set<string>();
  }

  return new Set(stored === "" ? [] : stored.split(" "));
};

const writeDismissed = (key: string, ids: ReadonlySet<string>) => {
  if (!writeStored(key, [...ids].join(" "))) {
    unstored.set(key, ids);
  }
};

/**
 * The ended jobs of an object this viewer dismissed, kept in this browser, or for this visit where
 * storage is blocked. Read once hydrated, as the server has none. A dismissal keeps only the ids
 * still listed, so the stored list stays as short as the jobs list.
 */
export const useDismissedJobs = (workspace: string, objectId: string) => {
  const key = keyOf(workspace, objectId);
  const hydrated = useIsHydrated();
  const [here, setHere] = useState<{ ids: ReadonlySet<string>; key: string } | null>(null);
  const stored = hydrated ? readDismissed(key) : new Set<string>();
  const dismissed = here?.key === key ? here.ids : stored;

  const dismiss = (id: string, listed: readonly string[]) => {
    const ids = new Set([...dismissed].filter((known) => listed.includes(known))).add(id);
    setHere({ ids, key });
    writeDismissed(key, ids);
  };

  return { dismiss, dismissed };
};
