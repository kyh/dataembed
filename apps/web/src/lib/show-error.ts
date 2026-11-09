import { ORPCError } from "@orpc/client";
import { toast } from "@repo/ui/components/sonner";

import { listChangedData } from "@repo/contract/error-data";

/** Every mutation's failure shows this way unless `meta.errorToast` is false. */
export const showError = (problem: Error | string) => {
  toast.error(problem instanceof Error ? problem.message : problem);
};

const REFUSAL_CODES: ReadonlySet<string> = new Set(["CONFLICT", "FORBIDDEN", "NOT_FOUND"]);

/** Refused because what the caller read changed under it: won't change on another try. */
export const isRefusal = (error: Error): boolean =>
  error instanceof ORPCError &&
  (REFUSAL_CODES.has(error.code) || listChangedData.safeParse(error.data).success);
