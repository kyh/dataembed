import { setTimeout as delay } from "node:timers/promises";

import { timeoutError } from "../errors";

/**
 * Settles with `work`, or rejects with a timeout after `ms` (calling `onTimeout` first so the
 * caller can cancel what is still running).
 */
export const withDeadline = async <T>(work: Promise<T>, ms: number, onTimeout: () => void) => {
  const controller = new AbortController();
  const deadline = async () => {
    await delay(ms, undefined, { signal: controller.signal });
    onTimeout();
    throw timeoutError();
  };
  try {
    return await Promise.race([work, deadline()]);
  } finally {
    controller.abort();
  }
};
