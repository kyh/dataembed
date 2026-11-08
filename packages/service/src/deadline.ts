/**
 * The one deadline: stop waiting for work that runs past its time budget. The budget is a signal
 * (plugin code gets it as `ctx.signal` and is expected to honor it) or a number of milliseconds (a
 * statement, a transaction, logging a write's activity). Either way a caller is never held past
 * it, plus an optional grace; the abandoned work keeps running and its outcome is ignored, so
 * `onExpire` is where the caller cancels what it can.
 */
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

/** Work ran past its time budget and the caller stopped waiting for it. */
export class DeadlineError extends Error {
  override name = "DeadlineError";
}

export interface DeadlineOptions {
  /** What the expiry rejects with; by default a `DeadlineError` with `message`. */
  error?: () => Error;
  /** How long to keep waiting once the deadline passed (work reacting to an abort wraps up). */
  graceMs?: number;
  message?: string;
  /** Called once the deadline and its grace passed, before the expiry rejects: cancel here. */
  onExpire?: () => void;
}

/** Resolves once `deadline` passed (a signal aborted, or that many ms) and `graceMs` after, unless `stop` aborts first. */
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

/**
 * `work`'s outcome, or (once `deadline` and `graceMs` passed with `work` still running) a call to
 * `onExpire` and a rejection with `error()`, by default a `DeadlineError` with `message`. Work that
 * settles first leaves no timer behind.
 */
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
