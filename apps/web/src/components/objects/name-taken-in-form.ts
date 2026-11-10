"use client";

import { refusalReasonOf } from "@repo/contract/error-data";
import { showError } from "@/lib/show-error";

/**
 * How an object create or rename shows its failure. A name taken (`name-taken`) was taken by
 * another tab or an agent after the page read the names: the write stays pending until they are
 * read again (its `invalidates`), and the form then says so next to the name and holds its
 * button, as for a name it knew was taken. Any other failure is a toast.
 */
export const NAME_TAKEN_IN_FORM = {
  meta: { errorToast: false },
  onError: (error: Error) => {
    if (refusalReasonOf(error) !== "name-taken") {
      showError(error);
    }
  },
} as const;
