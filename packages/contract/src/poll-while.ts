/**
 * Reads `read` again each time the reader asks for the next value, for as long as `going` holds
 * when it asks. A loop over it never starts a read before the one before has settled, and holds
 * nothing of the reads it is done with, so it can run for as long as a connection stays open.
 */
export const pollWhile = <Value>(going: () => boolean, read: () => Promise<Value>) =>
  ({
    [Symbol.asyncIterator]: () => ({
      next: async () =>
        going()
          ? { done: false as const, value: await read() }
          : { done: true as const, value: undefined },
    }),
  }) satisfies AsyncIterable<Value>;
