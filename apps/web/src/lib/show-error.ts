import { toast } from "@repo/ui/components/sonner";

import { refusalReasonOf } from "@repo/contract/error-data";
import { failureOf } from "@repo/contract/failure";
import { authRefusalOf } from "@/auth/auth-refusal";

/**
 * A reorder's `list-changed` refusal tells an agent what to send; a person just tries again.
 * better-auth's reason is in its answer's body: the error it throws has only the status text.
 */
const messageOf = (error: Error) => {
  if (refusalReasonOf(error) === "list-changed") {
    return "This list changed in the meantime. Try again.";
  }
  const refusal = authRefusalOf(error);
  if (refusal === null) {
    return error.message;
  }
  return refusal.message ?? `That didn't go through (${refusal.status}). Try again.`;
};

/** Every mutation's failure shows this way unless `meta.errorToast` is false. */
export const showError = (problem: Error | string) => {
  toast.error(problem instanceof Error ? messageOf(problem) : problem);
};

/** Refused because what the caller read changed under it: won't change on another try. */
export const isRefusal = (error: Error): boolean => {
  const { kind } = failureOf(error);
  switch (kind) {
    case "missing":
    case "forbidden":
    case "stale": {
      return true;
    }
    case "invalid":
    case "blocked":
    case "unconfirmed":
    case "transient": {
      return false;
    }
    default: {
      return kind satisfies never;
    }
  }
};
