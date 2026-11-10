import { isDeepStrictEqual } from "node:util";

import { conflict } from "./errors";

/** A settings row's fields that a write changed, as an activity entry logs them. */
export interface FieldChanges<T> {
  after: Partial<T>;
  before: Partial<T>;
}

const isEmpty = <T>({ after }: FieldChanges<T>) => Object.keys(after).length === 0;

export const changedFields = <T extends object>(
  before: T,
  after: T,
  keys: readonly (keyof T)[],
): FieldChanges<T> | null => {
  const changes: FieldChanges<T> = { after: {}, before: {} };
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
 * Each field's `before` again, where it still holds the change's `after`: a field changed since is
 * left alone, and when every one is, `changedAgainSince(subject)` is thrown. Itself a change, so
 * undoing an undo redoes it.
 */
export const undoneFields = <T extends object>(
  now: T,
  changes: FieldChanges<T>,
  keys: readonly (keyof T)[],
  subject: string,
): FieldChanges<T> => {
  const undone: FieldChanges<T> = { after: {}, before: {} };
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
