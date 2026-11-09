import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";

export interface Timed<T> {
  error: Error | null;
  ms: number;
  value: T | null;
}

export const timed = async <T>(work: Promise<T>): Promise<Timed<T>> => {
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
  while (Date.now() < deadline) {
    if (await check()) {
      return;
    }
    await sleep(intervalMs);
  }
  assert.fail(`never: ${what}`);
};

export const waitFor = async <T>(
  check: () => Promise<T | null | undefined>,
  { intervalMs = 50, timeoutMs = 10_000 } = {},
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== null && value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out after ${timeoutMs} ms`);
    }
    await sleep(intervalMs);
  }
};
