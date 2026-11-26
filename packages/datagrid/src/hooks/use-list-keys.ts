import * as React from "react";

let nextKey = 0;

const createKey = () => {
  nextKey += 1;

  return `item-${nextKey}`;
};

const createKeys = (count: number) => Array.from({ length: count }, createKey);

/**
 * Stable React/drag keys for a list whose items have no ids of their own (e.g. filter
 * conditions). A length change is reconciled by position (new keys at the end, the tail
 * dropped), so only what position can't tell needs a call: `remove(i)` and `reorder(keys)`.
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
    keys: currentKeys,
    remove: (index: number) => {
      setKeys((previous) => previous.filter((_, i) => i !== index));
    },
    reorder: (next: string[]) => {
      setKeys(next);
    },
  };
};
