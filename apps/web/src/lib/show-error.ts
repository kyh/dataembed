import { ORPCError } from "@orpc/client";
import type { WriteWarning } from "@repo/contract/record/record-schema";
import { toast } from "@repo/ui/components/sonner";
import { z } from "zod";

/**
 * Whether a write failed without knowing whether it was saved (`OUTCOME_UNKNOWN`: the connection
 * to the database broke while it was saving). Its message names the records to check.
 */
export const isOutcomeUnknown = (cause: unknown) =>
  cause instanceof ORPCError && cause.code === "OUTCOME_UNKNOWN";

/**
 * Shows a failed action as an error toast: the error's message, or the text given for a throw
 * that wasn't an Error. A write whose outcome is unknown stays until dismissed, since the person
 * has to check the records it names before making the change again. Every mutation's failure
 * shows this way unless it says otherwise (`meta.errorToast`, `query-client.ts`).
 */
export const showError = (problem: Error | string) => {
  if (problem instanceof Error && isOutcomeUnknown(problem)) {
    toast.error(problem.message, { closeButton: true, duration: Number.POSITIVE_INFINITY });
    return;
  }
  toast.error(problem instanceof Error ? problem.message : problem);
};

/** An answer with a write's warning: what `showWriteWarning` reads from any mutation's answer. */
export const answerWithWarning = z.object({
  warning: z.object({
    code: z.enum(["RECORDING_DELAYED", "VALUES_NOT_KEPT"]),
    message: z.string(),
  }) satisfies z.ZodType<Pick<WriteWarning, "code" | "message">>,
});

/**
 * Shows a write's warning (the change was saved, with a note on its bookkeeping). Activity still
 * being recorded (`RECORDING_DELAYED`) is a passing note: it lands by itself. Field values that
 * weren't kept (`VALUES_NOT_KEPT`) are a warning that stays until dismissed: the person may need
 * to set those fields again. Neither asks to redo the write (a create would make a duplicate).
 */
export const showWriteWarning = (warning: Pick<WriteWarning, "code" | "message">) => {
  if (warning.code === "RECORDING_DELAYED") {
    toast.info(warning.message);
  } else {
    toast.warning(warning.message, { closeButton: true, duration: Number.POSITIVE_INFINITY });
  }
};
