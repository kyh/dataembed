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
 * Shows a write's warning (the change was saved, but not its activity or some field values) as
 * a warning toast that stays until dismissed: the person may need to set those fields again, and
 * must not redo the write itself (a create would make a duplicate).
 */
export const showWriteWarning = (warning: WriteWarning | undefined) => {
  if (warning) {
    toast.warning(warning.message, { closeButton: true, duration: Number.POSITIVE_INFINITY });
  }
};
