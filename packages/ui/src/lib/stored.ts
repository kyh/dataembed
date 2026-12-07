import { jsonFromText } from "@repo/contract/value/value-text";
import { createAtom } from "@tanstack/react-store";
import type { Atom } from "@tanstack/react-store";
import type { z } from "zod";

/** `local` outlives the browser tab; `session` lasts as long as it, a reload included. */
type StorageArea = "local" | "session";

const storageOf = (area: StorageArea) => {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    return area === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
};

export const readStored = (key: string, area: StorageArea = "local") => {
  try {
    return storageOf(area)?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

/** Null removes the key. False where storage is blocked or full. */
export const writeStored = (key: string, value: string | null, area: StorageArea = "local") => {
  const storage = storageOf(area);

  try {
    if (value === null) {
      storage?.removeItem(key);
    } else {
      storage?.setItem(key, value);
    }

    return storage !== null;
  } catch {
    return false;
  }
};

/**
 * One value kept in this browser: `get` reads it, `update` is its one writer and sees every update
 * before it, `subscribe` tells of each change. `onServer` is what the server renders, and so what
 * the first client render shows until storage is read.
 */
export interface StoredValue<T> {
  get: () => T;
  onServer: T;
  subscribe: (onChange: () => void) => () => void;
  update: (change: (current: T) => T) => void;
}

interface StoredValueOptions<T, Args extends readonly string[]> {
  /** Defaults to `local`. */
  area?: StorageArea;
  keyOf: (...args: Args) => string;
  onServer: T;
  /** Total: what to show for the stored text, or for none (`null`) and for text it can't read. */
  parse: (text: string | null) => T;
  /**
   * `browser`: every window of this browser shows one value, so a change in one reaches the
   * others. `window`: each window keeps its own from the moment it reads storage, and storage is
   * only where the next page load starts.
   */
  scope: "browser" | "window";
  /** The text to store, null to remove the key. */
  text: (value: T) => string | null;
}

/**
 * A kind of browser-kept value, one per key `keyOf` gives. Storage is read once, on the key's
 * first use, and every update is kept in memory first, so a value lives for the page's lifetime
 * even where storage is blocked. Keys and stored text are the caller's, unchanged.
 */
export const storedValue = <T, Args extends readonly string[]>({
  area = "local",
  keyOf,
  onServer,
  parse,
  scope,
  text,
}: StoredValueOptions<T, Args>) => {
  const kept = new Map<string, { atom: Atom<T>; value: StoredValue<T> }>();
  let following = false;

  const follow = () => {
    if (following || scope === "window" || typeof window === "undefined") {
      return;
    }

    following = true;
    window.addEventListener("storage", (event) => {
      if (event.storageArea !== storageOf(area)) {
        return;
      }

      for (const [key, { atom }] of kept) {
        if (event.key === null || event.key === key) {
          atom.set(parse(readStored(key, area)));
        }
      }
    });
  };

  const make = (key: string) => {
    follow();
    const atom = createAtom(parse(readStored(key, area)));

    const value = {
      get: () => atom.get(),
      onServer,
      subscribe: (onChange) => atom.subscribe(onChange).unsubscribe,
      update: (change) => {
        const next = change(atom.get());
        atom.set(next);
        writeStored(key, text(next), area);
      },
    } satisfies StoredValue<T>;

    kept.set(key, { atom, value });

    return value;
  };

  return (...args: Args) => {
    const key = keyOf(...args);

    return kept.get(key)?.value ?? make(key);
  };
};

/** A value kept as JSON: `fallback` for none stored, and for text `schema` doesn't read. */
export const storedJson = <T>(schema: z.ZodType<T>, fallback: T) => ({
  parse: (text: string | null) => schema.catch(fallback).parse(jsonFromText(text ?? "")),
  text: (value: T) => JSON.stringify(value),
});

/** A setting that is on until turned off: only "off" is stored. */
export const ON_UNLESS_OFF = {
  parse: (text: string | null) => text !== "off",
  text: (on: boolean) => (on ? null : "off"),
};
