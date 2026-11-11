// Browser storage can throw (blocked site data, a private window): what a page keeps there is a
// convenience, so a read then answers null and a write is dropped.

export const readStored = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

/** Null removes the key. */
export const writeStored = (key: string, value: string | null) => {
  try {
    if (value === null) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Not kept: the page works on without it.
  }
};
