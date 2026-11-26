/**
 * Runs `step` on each item, each after the one before has settled, and resolves to their results
 * in the items' order. The first step that rejects rejects the whole run, and no later step starts.
 */
export const runInOrder = async <Item, Result>(
  items: Iterable<Item>,
  step: (item: Item, index: number) => Promise<Result>,
) => {
  const iterator = items[Symbol.iterator]();
  const results: Result[] = [];

  const runFrom = async (index: number) => {
    const next = iterator.next();

    if (next.done === true) {
      return;
    }

    results.push(await step(next.value, index));
    await runFrom(index + 1);
  };

  await runFrom(0);

  return results;
};
