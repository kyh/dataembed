import type { MutationKey } from "@tanstack/react-query";
import { mutationOptions } from "@tanstack/react-query";

interface AbortableProcedure<In, Out> {
  call: (input: In, options: { signal: AbortSignal }) => Promise<Out>;
  mutationKey: () => MutationKey;
}

/**
 * A procedure's call as a mutation that takes the caller's AbortSignal. It keeps the procedure's
 * key, so its declared `invalidates` still apply, and shows no toast: an abort is no failure, so
 * the caller shows the ones that are.
 */
export const abortableMutationOptions = <In, Out>(procedure: AbortableProcedure<In, Out>) =>
  mutationOptions<Out, Error, { input: In; signal: AbortSignal }>({
    meta: { errorToast: false },
    mutationFn: async ({ input, signal }) => await procedure.call(input, { signal }),
    mutationKey: procedure.mutationKey(),
  });
