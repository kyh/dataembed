/**
 * A counting semaphore for this process: at most `max` holders at once. Used to cap how many
 * connections of the app pool one kind of work may hold, so it can't starve everything else that
 * needs the pool (sign-in, reads, other tenants).
 *
 * Holders may name a key (a workspace): at most `perKeyMax` of them hold a slot per key, so one
 * tenant can't take every slot, and a freed slot goes round-robin to the next key with a waiter
 * that may take it (first come, first served within a key). A waiter whose `signal` aborts leaves
 * the queue, and `use` rejects with the signal's reason; it never takes or keeps a slot.
 */
export interface SemaphoreUseOptions {
  /** Whose slot this is: holders of one key count against `perKeyMax`. None: a key of its own. */
  key?: string;
  /** Aborting it while waiting for a slot gives up: `use` rejects with its reason. */
  signal?: AbortSignal;
}

export interface Semaphore {
  /** Runs `work` once a slot is free, and frees it when `work` settles. */
  use: <T>(work: () => Promise<T>, options?: SemaphoreUseOptions) => Promise<T>;
}

/** A queued holder: resumed once it holds a slot. */
interface Waiter {
  grant: () => void;
}

type Key = string | symbol;

export const createSemaphore = (
  max: number,
  { perKeyMax = max }: { perKeyMax?: number } = {},
): Semaphore => {
  let held = 0;
  const heldByKey = new Map<Key, number>();
  const waitingByKey = new Map<Key, Waiter[]>();
  /** Keys with a waiter, in the order they are served next. */
  const rotation: Key[] = [];

  const holdersOf = (key: Key) => heldByKey.get(key) ?? 0;

  const take = (key: Key) => {
    held += 1;
    heldByKey.set(key, holdersOf(key) + 1);
  };

  const free = (key: Key) => {
    held -= 1;
    const left = holdersOf(key) - 1;
    if (left > 0) {
      heldByKey.set(key, left);
    } else {
      heldByKey.delete(key);
    }
  };

  const forget = (key: Key, waiter: Waiter) => {
    const queue = waitingByKey.get(key) ?? [];
    const index = queue.indexOf(waiter);
    if (index !== -1) {
      queue.splice(index, 1);
    }
    if (queue.length === 0) {
      waitingByKey.delete(key);
      const position = rotation.indexOf(key);
      if (position !== -1) {
        rotation.splice(position, 1);
      }
    }
  };

  /** Hands free slots to waiters: the first key in the rotation under its cap, then the next. */
  const dispatch = () => {
    for (;;) {
      const key =
        held < max ? rotation.find((candidate) => holdersOf(candidate) < perKeyMax) : undefined;
      const waiter = key === undefined ? undefined : waitingByKey.get(key)?.[0];
      if (key === undefined || waiter === undefined) {
        return;
      }
      // Served: the key goes to the back of the rotation, or leaves it with its last waiter.
      rotation.splice(rotation.indexOf(key), 1);
      forget(key, waiter);
      if (waitingByKey.has(key)) {
        rotation.push(key);
      }
      take(key);
      waiter.grant();
    }
  };

  const acquire = async (key: Key, signal: AbortSignal | undefined) => {
    signal?.throwIfAborted();
    if (held < max && holdersOf(key) < perKeyMax && !waitingByKey.has(key)) {
      take(key);
      return;
    }
    // oxlint-disable-next-line promise/avoid-new -- a waiter is resumed by whoever frees a slot, outside this code
    await new Promise<void>((resolve, reject) => {
      const waiter: Waiter = { grant: resolve };
      const giveUp = () => {
        forget(key, waiter);
        reject(signal?.reason);
      };
      waiter.grant = () => {
        signal?.removeEventListener("abort", giveUp);
        resolve();
      };
      const queue = waitingByKey.get(key);
      if (queue) {
        queue.push(waiter);
      } else {
        waitingByKey.set(key, [waiter]);
        rotation.push(key);
      }
      signal?.addEventListener("abort", giveUp, { once: true });
    });
  };

  return {
    use: async (work, { key, signal } = {}) => {
      const holder: Key = key ?? Symbol("holder");
      await acquire(holder, signal);
      try {
        return await work();
      } finally {
        free(holder);
        dispatch();
      }
    },
  };
};
