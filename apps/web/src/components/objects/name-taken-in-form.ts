"use client";

import { ORPCError } from "@orpc/client";

import { nameTakenData } from "@repo/contract/error-data";
import { showError } from "@/lib/show-error";

/**
 * How an object create or rename shows its failure. A name taken (`nameTakenData`) was taken by
 * another tab or an agent after the page read the names: the write's effects read them again
 * (`mutation-effects.ts`), so the form says so next to the name and holds its button, as for a
 * name it knew was taken. Any other failure is a toast.
 */
export const NAME_TAKEN_IN_FORM = {
  meta: { errorToast: false },
  onError: (error: Error) => {
    if (!(error instanceof ORPCError && nameTakenData.safeParse(error.data).success)) {
      showError(error);
    }
  },
} as const;
