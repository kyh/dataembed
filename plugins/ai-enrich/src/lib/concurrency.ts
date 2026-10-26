/**
 * Maps `items` through `fn` with at most `limit` calls in flight, preserving input order in the
 * result. `fn` should handle its own errors: once a call rejects, no further item starts, and the
 * map rejects with that first error after the calls already in flight have settled (so nothing
 * it started is still running when the caller sees the failure).
 */
export const mapWithConcurrency = async <TItem, TResult>(
  items: readonly TItem[],
  limit: number,
  fn: (item: TItem, index: number) => Promise<TResult>,
): Promise<TResult[]> => {
  const results: TResult[] = Array.from({ length: items.length });
  /** Rejections, in the order they happened: the first one stops every worker. */
  const errors: unknown[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (errors.length === 0 && next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item !== undefined) {
        try {
          results[index] = await fn(item, index);
        } catch (error) {
          errors.push(error);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (errors.length > 0) {
    throw errors[0];
  }
  return results;
};
