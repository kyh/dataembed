/**
 * A counting semaphore for this process: at most `max` holders at once, the rest wait in arrival
 * order. Used to cap how many connections of the app pool one kind of work may hold, so it can't
 * starve everything else that needs the pool (sign-in, reads, other tenants).
 */
export interface Semaphore {
  /** Runs `work` once a slot is free, and frees it when `work` settles. */
  use: <T>(work: () => Promise<T>) => Promise<T>;
}

export const createSemaphore = (max: number): Semaphore => {
  let held = 0;
  const waiting: (() => void)[] = [];

  const acquire = async () => {
    if (held < max) {
      held += 1;
      return;
    }
    // oxlint-disable-next-line promise/avoid-new -- a waiter is resumed by whoever frees a slot, outside this code
    await new Promise<void>((resolve) => {
      waiting.push(resolve);
    });
  };

  const release = () => {
    const next = waiting.shift();
    if (next) {
      // The slot passes straight to the next waiter: `held` stays as it is.
      next();
      return;
    }
    held -= 1;
  };

  return {
    use: async (work) => {
      await acquire();
      try {
        return await work();
      } finally {
        release();
      }
    },
  };
};
