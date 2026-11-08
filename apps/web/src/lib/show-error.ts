import { toast } from "@repo/ui/components/sonner";

/**
 * Shows a failed action as an error toast: the error's message, or the text given for a throw
 * that wasn't an Error. Every mutation's failure shows this way unless it says otherwise
 * (`meta.errorToast`, `query-client.ts`).
 */
export const showError = (problem: Error | string) => {
  toast.error(problem instanceof Error ? problem.message : problem);
};
