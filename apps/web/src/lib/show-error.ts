import { toast } from "@repo/ui/components/sonner";

import { refusalReasonOf } from "@repo/contract/error-data";
import { failureOf } from "@repo/contract/failure";
import { authRefusalOf } from "@/auth/auth-refusal";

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
export const isRefusal = (error: Error) => {
  const { kind } = failureOf(error);

  switch (kind) {
    case "missing":
    case "forbidden":
    case "stale": {
      return true;
    }

    case "invalid":
    case "blocked":
    case "needs_password":
    case "unconfirmed":
    case "transient": {
      return false;
    }

    default: {
      return kind satisfies never;
    }
  }
};
