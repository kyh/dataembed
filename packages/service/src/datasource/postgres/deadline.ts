import { setTimeout as delay } from "node:timers/promises";

import { timeoutError } from "../errors";

/**
 * Settles with `work`, or rejects with `expired()` (by default a data-source timeout) after `ms`,
 * calling `onTimeout` first so the caller can cancel what is still running.
 */
export const withDeadline = async <T>(
  work: Promise<T>,
  ms: number,
  onTimeout: () => void,
  expired: () => Error = timeoutError,
) => {
  const controller = new AbortController();
  const deadline = async () => {
    await delay(ms, undefined, { signal: controller.signal });
    onTimeout();
    throw expired();
  };
  try {
    return await Promise.race([work, deadline()]);
  } finally {
    controller.abort();
  }
};
