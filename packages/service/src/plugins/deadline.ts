/**
 * Deadlines for plugin code. Plugins get their time budget as `ctx.signal` and are expected to
 * honor it, but a plugin that ignores it must not hang the request, the event dispatch or the run
 * engine: `withDeadline` stops waiting once the signal aborts (plus an optional grace period).
 */
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

/** Plugin code ran past its time budget and the caller stopped waiting for it. */
export class DeadlineError extends Error {
  override name = "DeadlineError";
}

/** Rejects `graceMs` after `signal` aborts, unless `stop` aborts first. */
const expire = async (signal: AbortSignal, graceMs: number, stop: AbortSignal, message: string) => {
  if (!signal.aborted) {
    await once(signal, "abort", { signal: stop });
  }
  await sleep(graceMs, undefined, { signal: stop });
  throw new DeadlineError(message);
};

/**
 * `work`'s outcome, or a `DeadlineError` with `message` when it is still running `graceMs` after
 * `signal` aborted. The abandoned work keeps running; its outcome is ignored.
 */
export const withDeadline = async <T>(
  work: Promise<T>,
  signal: AbortSignal,
  { graceMs = 0, message = "It took too long and was stopped." } = {},
) => {
  const stop = new AbortController();
  const deadline = expire(signal, graceMs, stop.signal, message);
  try {
    return await Promise.race([work, deadline]);
  } finally {
    stop.abort();
    // Once stopped the deadline rejects with an AbortError, which means nothing.
    await deadline.catch(() => null);
  }
};
