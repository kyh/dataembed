"use client";

import { ORPCError } from "@orpc/client";
import type { QueryClient } from "@tanstack/react-query";

import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";
import { isStaleWorkspaceError } from "@/orpc/stale-workspace";

/**
 * The `onError` of an object create or rename. Its CONFLICT (other than a stale tab's) is the
 * name being taken: another tab or an agent took it after the page read the names. They are read
 * again, so the form says so next to the name and holds its button, as for a name it knew was
 * taken. Any other failure is a toast.
 */
export const refetchNamesOnConflict = (queryClient: QueryClient) => (error: Error) => {
  if (error instanceof ORPCError && error.code === "CONFLICT" && !isStaleWorkspaceError(error)) {
    void queryClient.invalidateQueries({ queryKey: orpc.objects.list.key() });
    return;
  }
  showError(error);
};
