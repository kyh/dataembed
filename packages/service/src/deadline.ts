// The abandoned work keeps running and its outcome is ignored, so `onExpire` is where the caller
// cancels what it can.
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

export class DeadlineError extends Error {
  override name = "DeadlineError";
}

export interface DeadlineOptions {
  error?: () => Error;
  /** How long to keep waiting once the deadline passed (work reacting to an abort wraps up). */
  graceMs?: number;
  message?: string;
  onExpire?: () => void;
}

const passed = async (deadline: AbortSignal | number, graceMs: number, stop: AbortSignal) => {
  if (!(deadline instanceof AbortSignal)) {
    await sleep(deadline + graceMs, undefined, { signal: stop });
    return;
  }
  if (!deadline.aborted) {
    await once(deadline, "abort", { signal: stop });
  }
  await sleep(graceMs, undefined, { signal: stop });
};

export const withDeadline = async <T>(
  work: Promise<T>,
  deadline: AbortSignal | number,
  {
    error,
    graceMs = 0,
    message = "It took too long and was stopped.",
    onExpire,
  }: DeadlineOptions = {},
): Promise<T> => {
  const stop = new AbortController();
  const expiry = (async () => {
    await passed(deadline, graceMs, stop.signal);
    onExpire?.();
    throw error ? error() : new DeadlineError(message);
  })();
  try {
    return await Promise.race([work, expiry]);
  } finally {
    stop.abort();
    // Once stopped the expiry rejects with an AbortError, which means nothing.
    await expiry.catch(() => null);
  }
};
