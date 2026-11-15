"use client";

import { usePageRestored } from "./use-page-restored";

/** What it reads of a `useMutation` result. */
interface LeavingMutation {
  isPending: boolean;
  isSuccess: boolean;
  reset: () => void;
}

/**
 * For a mutation whose success leaves the page, by opening another or sending the browser away:
 * true from the press until the page is gone, so what started it stays busy while the next page
 * loads instead of offering a second press. A failure gives it back, and so does Back when the
 * browser restores the page from its back/forward cache, the success still on it.
 */
export const useLeaving = (mutation: LeavingMutation): boolean => {
  usePageRestored(mutation.reset);
  return mutation.isPending || mutation.isSuccess;
};
