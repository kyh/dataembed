/**
 * Map over items with bounded concurrency. Results keep input order.
 * Errors reject the whole map — callers that want per-item error
 * isolation should catch inside `fn`.
 */
export const mapWithConcurrency = async <T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> => {
  const queue = items.map((item, index) => ({ index, item }));
  const results: R[] = [];

  const worker = async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      results[entry.index] = await fn(entry.item, entry.index);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return results;
};
