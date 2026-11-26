import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

export const timed = async <T>(work: Promise<T>) => {
  const started = Date.now();

  try {
    const value = await work;

    return { error: null, ms: Date.now() - started, value };
  } catch (error) {
    return {
      error: error instanceof Error ? error : new Error(String(error)),
      ms: Date.now() - started,
      value: null,
    };
  }
};

export const until = async (
  check: () => boolean | Promise<boolean>,
  what: string,
  timeoutMs = 5000,
  intervalMs = 20,
) => {
  const deadline = Date.now() + timeoutMs;

  const poll = async () => {
    if (Date.now() >= deadline) {
      assert.fail(`never: ${what}`);
    }

    if (await check()) {
      return;
    }

    await sleep(intervalMs);
    await poll();
  };

  await poll();
};
