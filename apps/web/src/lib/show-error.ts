import { toast } from "@repo/ui/components/sonner";

import { refusalReasonOf } from "@repo/contract/error-data";
import { failureOf } from "@repo/contract/failure";

/** A reorder's `list-changed` refusal tells an agent what to send; a person just tries again. */
const messageOf = (error: Error) =>
  refusalReasonOf(error) === "list-changed"
    ? "This list changed in the meantime. Try again."
    : error.message;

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
