"use client";

import { useStored } from "@repo/ui/hooks/use-stored";
import { storedValue } from "@repo/ui/lib/stored";

const NONE_DISMISSED: ReadonlySet<string> = new Set();

const dismissedJobsOf = storedValue({
  keyOf: (workspace: string, objectId: string) =>
    `dataembed:dismissed-jobs:${workspace}:${objectId}`,
  onServer: NONE_DISMISSED,
  parse: (text) => (text === null || text === "" ? NONE_DISMISSED : new Set(text.split(" "))),
  scope: "browser",
  text: (ids) => [...ids].join(" "),
});

/**
 * The ended jobs of an object this viewer dismissed, kept in this browser, or for this visit where
 * storage is blocked. None while the server renders and the page hydrates. A dismissal keeps only
 * the ids still listed, so the stored list stays as short as the jobs list.
 */
export const useDismissedJobs = (workspace: string, objectId: string) => {
  const stored = dismissedJobsOf(workspace, objectId);

  return {
    dismiss: (id: string, listed: readonly string[]) => {
      stored.update((dismissed) =>
        new Set([...dismissed].filter((known) => listed.includes(known))).add(id),
      );
    },
    dismissed: useStored(stored),
  };
};
