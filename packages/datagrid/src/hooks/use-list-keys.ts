import * as React from "react";

let nextKey = 0;

const createKey = (): string => {
  nextKey += 1;
  return `item-${nextKey}`;
};

const createKeys = (count: number): string[] => Array.from({ length: count }, createKey);

/**
 * Stable React/drag keys for a list whose items have no ids of their own (e.g. filter
 * conditions). Update them together with the list: `remove(i)`, `reorder(keys)`, `append()`.
 * If the list's length changes elsewhere, keys are reconciled by position.
 */
export const useListKeys = (count: number) => {
  const [keys, setKeys] = React.useState(() => createKeys(count));
  let currentKeys = keys;
  if (keys.length !== count) {
    currentKeys =
      count > keys.length ? [...keys, ...createKeys(count - keys.length)] : keys.slice(0, count);
    setKeys(currentKeys);
  }

  return {
    append: () => setKeys((previous) => [...previous, createKey()]),
    keys: currentKeys,
    remove: (index: number) => setKeys((previous) => previous.filter((_, i) => i !== index)),
    reorder: (next: string[]) => setKeys(next),
    reset: () => setKeys([]),
  };
};
