import { toast } from "@repo/ui/components/sonner";

import { failureOf } from "@repo/contract/failure";

/** Every mutation's failure shows this way unless `meta.errorToast` is false. */
export const showError = (problem: Error | string) => {
  toast.error(problem instanceof Error ? problem.message : problem);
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
    case "transient": {
      return false;
    }
    default: {
      return kind satisfies never;
    }
  }
};
