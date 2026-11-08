import { ORPCError } from "@orpc/client";
import { toast } from "@repo/ui/components/sonner";

import { listChangedData } from "@repo/contract/error-data";

/**
 * Shows a failed action as an error toast: the error's message, or the text given for a throw
 * that wasn't an Error. Every mutation's failure shows this way unless it says otherwise
 * (`meta.errorToast`, `query-client.ts`).
 */
export const showError = (problem: Error | string) => {
  toast.error(problem instanceof Error ? problem.message : problem);
};

/** Refusals that won't change on another try and say the caller's read is out of date. */
const REFUSAL_CODES: ReadonlySet<string> = new Set(["CONFLICT", "FORBIDDEN", "NOT_FOUND"]);

/**
 * Whether a write was refused because what the caller read changed under it: what it acts on is
 * gone (NOT_FOUND), taken (CONFLICT), out of the viewer's reach now (FORBIDDEN), or, for an
 * order, no longer the list it orders (`listChangedData`).
 */
export const isRefusal = (error: Error): boolean =>
  error instanceof ORPCError &&
  (REFUSAL_CODES.has(error.code) || listChangedData.safeParse(error.data).success);
