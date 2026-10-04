/**
 * Per-provider timeout that stays armed even when the caller passes its own
 * signal: whichever aborts first wins.
 */
export const withTimeout = (signal: AbortSignal | undefined, timeoutMs: number): AbortSignal => {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
};
