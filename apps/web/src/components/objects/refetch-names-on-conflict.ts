"use client";

import { ORPCError } from "@orpc/client";
import type { QueryClient } from "@tanstack/react-query";

import { nameTakenData } from "@repo/contract/error-data";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/react";

/**
 * The `onError` of an object create or rename. A name taken (`nameTakenData`) was taken by
 * another tab or an agent after the page read the names. They are read again, so the form says so
 * next to the name and holds its button, as for a name it knew was taken. Any other failure is a
 * toast.
 */
export const refetchNamesOnConflict = (queryClient: QueryClient) => (error: Error) => {
  if (error instanceof ORPCError && nameTakenData.safeParse(error.data).success) {
    void queryClient.invalidateQueries({ queryKey: orpc.objects.list.key() });
    return;
  }
  showError(error);
};
