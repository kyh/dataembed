import type { QueryClient } from "@tanstack/react-query";

import { isOutcomeUnknown, showWriteError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

/**
 * A record write landed, or may have: every read that shows records (lists, the record page, its
 * related lists and timeline, home's activity). `lists: "stale"` only marks record lists stale,
 * for the grid after its own write: the rows a person just touched stay where they are (a
 * re-sort would move them away mid-edit) until the next natural refetch.
 */
export const invalidateRecordReads = (
  queryClient: QueryClient,
  { lists = "refetch" }: { lists?: "refetch" | "stale" } = {},
) =>
  Promise.all([
    queryClient.invalidateQueries({
      queryKey: orpc.records.list.key(),
      refetchType: lists === "stale" ? "none" : "active",
    }),
    queryClient.invalidateQueries({ queryKey: orpc.records.get.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.related.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.records.events.key() }),
    queryClient.invalidateQueries({ queryKey: orpc.workspace.get.key() }),
  ]);

/**
 * A record write failed: its message, and, when it may have been saved after all, the record
 * reads refetched (they come from the source).
 */
export const writeFailed = async (queryClient: QueryClient, failure: Error) => {
  showWriteError(failure);
  if (isOutcomeUnknown(failure)) {
    await invalidateRecordReads(queryClient);
  }
};
