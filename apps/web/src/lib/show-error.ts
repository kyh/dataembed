import { ORPCError } from "@orpc/client";
import type { WriteWarning } from "@repo/contract/record/record-schema";
import { toast } from "@repo/ui/components/sonner";

import { isStaleWorkspaceError } from "@/orpc/stale-workspace";

/**
 * What a failed action's toast says: the error's message (or the text given for a throw that
 * wasn't an Error). Null for a stale-workspace refusal: the tab is out of date, and the stale-tab
 * guard already says so in its own toast (or reloads the page), so a second toast would only
 * repeat the server's words on top of it.
 */
export const errorToShow = (problem: Error | string): string | null => {
  if (!(problem instanceof Error)) {
    return problem;
  }
  return isStaleWorkspaceError(problem) ? null : problem.message;
};

/**
 * Shows a failed action as an error toast (`errorToShow`), unless the tab is out of date. In a
 * `catch`, pass the error when it is one and a fallback text otherwise:
 * `showError(error instanceof Error ? error : "Couldn't remove them.")`.
 */
export const showError = (problem: Error | string) => {
  const message = errorToShow(problem);
  if (message !== null) {
    toast.error(message);
  }
};

/**
 * Shows a write's warning (the change was saved, with a note on its bookkeeping). Activity still
 * being recorded (`RECORDING_DELAYED`) is a passing note: it lands by itself. Field values that
 * weren't kept (`VALUES_NOT_KEPT`) are a warning that stays until dismissed: the person may need
 * to set those fields again. Neither asks to redo the write (a create would make a duplicate).
 */
export const showWriteWarning = (warning?: WriteWarning) => {
  if (warning?.code === "RECORDING_DELAYED") {
    toast.info(warning.message);
  } else if (warning) {
    toast.warning(warning.message, { closeButton: true, duration: Number.POSITIVE_INFINITY });
  }
};

/**
 * Whether a write failed without knowing whether it was saved (`OUTCOME_UNKNOWN`: the connection
 * to the database broke while it was saving). Its message names the records to check.
 */
export const isOutcomeUnknown = (cause: unknown) =>
  cause instanceof ORPCError && cause.code === "OUTCOME_UNKNOWN";

/**
 * Shows a failed write: like `showError`, but a write whose outcome is unknown stays until
 * dismissed, since the person has to check the records it names before making the change again.
 */
export const showWriteError = (problem: Error) => {
  if (isOutcomeUnknown(problem)) {
    toast.error(problem.message, { closeButton: true, duration: Number.POSITIVE_INFINITY });
    return;
  }
  showError(problem);
};
