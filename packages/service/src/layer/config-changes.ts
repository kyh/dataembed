import { isDeepStrictEqual } from "node:util";

import { conflict } from "../errors.ts";

/** A settings row's changed keys, before and after, as an activity entry logs them. */
export interface ConfigChanges<T> {
  after: Partial<T>;
  before: Partial<T>;
}

const isEmpty = <T>({ after }: ConfigChanges<T>) => Object.keys(after).length === 0;

export const changedKeys = <T extends object>(before: T, after: T, keys: readonly (keyof T)[]) => {
  const changes: ConfigChanges<T> = { after: {}, before: {} };

  for (const key of keys) {
    if (!isDeepStrictEqual(before[key], after[key])) {
      changes.before[key] = before[key];
      changes.after[key] = after[key];
    }
  }

  return isEmpty(changes) ? null : changes;
};

/** An undo that finds nothing it changed still as it left it. */
export const changedAgainSince = (subject: string) =>
  conflict(`${subject} changed again since, so there is nothing left to undo.`);

/**
 * Each key's `before` again, where it still holds the change's `after`: a key changed since is
 * left alone, and when every one is, `changedAgainSince(subject)` is thrown. Itself a change, so
 * undoing an undo redoes it.
 */
export const undoneKeys = <T extends object>(
  now: T,
  changes: ConfigChanges<T>,
  keys: readonly (keyof T)[],
  subject: string,
) => {
  const undone: ConfigChanges<T> = { after: {}, before: {} };

  for (const key of keys) {
    const before = changes.before[key];
    const after = changes.after[key];

    if (before !== undefined && after !== undefined && isDeepStrictEqual(now[key], after)) {
      undone.after[key] = before;
      undone.before[key] = now[key];
    }
  }

  if (isEmpty(undone)) {
    throw changedAgainSince(subject);
  }

  return undone;
};
