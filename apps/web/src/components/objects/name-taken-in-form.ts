"use client";

import { ORPCError } from "@orpc/client";
import type { QueryClient, QueryKey } from "@tanstack/react-query";

import { nameTakenData } from "@repo/contract/error-data";
import { showError } from "@/lib/show-error";
import { orpc } from "@/orpc/client";
import { readsRefreshed } from "@/orpc/mutation-effects";

const isNameTaken = (error: Error) =>
  error instanceof ORPCError && nameTakenData.safeParse(error.data).success;

/**
 * How an object create or rename shows its failure. A name taken (`nameTakenData`) was taken by
 * another tab or an agent after the page read the names: the write's effects read them again
 * (`mutation-effects.ts`), and the form says so next to the name and holds its button, as for a
 * name it knew was taken (`settleNameForm` keeps the write pending until then). Any other failure
 * is a toast.
 */
export const NAME_TAKEN_IN_FORM = {
  meta: { errorToast: false },
  onError: (error: Error) => {
    if (!isNameTaken(error)) {
      showError(error);
    }
  },
} as const;

/**
 * An object create or rename's `onSettled`, which keeps it pending until its form shows how it
 * ended: refused for a name taken, until the names were read again; done, until `shows` (the
 * reads the form compares with) were.
 */
export const settleNameForm = (
  error: Error | null,
  queryClient: QueryClient,
  shows: readonly QueryKey[] = [],
) => {
  if (error === null) {
    return readsRefreshed(queryClient, shows);
  }
  return readsRefreshed(queryClient, isNameTaken(error) ? [orpc.objects.list.key()] : []);
};
