import type { JsonObject } from "../value/value-schema.ts";
import { byCodeUnit, sameJson } from "../value/value-text.ts";
import type {
  Audience,
  LayerChange,
  LayerDelta,
  LayerEntries,
  LayerEntry,
  Layers,
} from "./layer-schema.ts";

const entryAt = (entries: LayerEntries, path: string) =>
  Object.hasOwn(entries, path) ? entries[path] : undefined;

const sameEntry = (a: LayerEntry | undefined, b: LayerEntry | undefined) =>
  a === undefined || b === undefined
    ? a === b
    : sameJson(a.value, b.value) && sameJson(a.base, b.base);

const sortedPaths = (paths: Iterable<string>) => [...new Set(paths)].toSorted(byCodeUnit);

export const keyedPath = (name: string, key: string) => `${name}:${key}`;

export const keyOf = (path: string, name: string) =>
  path.startsWith(`${name}:`) ? path.slice(name.length + 1) : null;

export const valuesOf = (entries: LayerEntries) =>
  Object.fromEntries(Object.entries(entries).map(([path, entry]) => [path, entry.value]));

/** The Just-me entries in force: those whose base is still what Everyone holds there. */
export const liveMine = ({ everyone, me }: Layers) =>
  Object.fromEntries(
    Object.entries(me).filter(([path, entry]) =>
      sameJson(entry.base, entryAt(everyone, path)?.value),
    ),
  );

export const resolveEntries = (layers: Layers) => {
  const live = liveMine(layers);

  return {
    values: { ...valuesOf(layers.everyone), ...valuesOf(live) },
    mine: sortedPaths(Object.keys(live)),
  };
};

const keptBy = (entries: LayerEntries, { reset = [], set = {} }: LayerChange) =>
  Object.entries(entries).filter(([path]) => !reset.includes(path) && !Object.hasOwn(set, path));

/**
 * Each value set records the Everyone value it is set over; one equal to Everyone's is dropped (it
 * inherits), and stale entries are pruned.
 */
export const withMine = (layers: Layers, change: LayerChange) => {
  const written = Object.entries(change.set ?? {}).flatMap<[string, LayerEntry]>(
    ([path, value]) => {
      const base = entryAt(layers.everyone, path)?.value;

      if (sameJson(value, base)) {
        return [];
      }

      return [[path, base === undefined ? { value } : { base, value }]];
    },
  );

  return Object.fromEntries([...keptBy(liveMine(layers), change), ...written]);
};

export const withEveryone = (everyone: LayerEntries, change: LayerChange) =>
  Object.fromEntries([
    ...keptBy(everyone, change),
    ...Object.entries(change.set ?? {}).map<[string, LayerEntry]>(([path, value]) => [
      path,
      { value },
    ]),
  ]);

export const changeLayer = (layers: Layers, audience: Audience, change: LayerChange) =>
  audience === "me"
    ? { ...layers, me: withMine(layers, change) }
    : { ...layers, everyone: withEveryone(layers.everyone, change) };

export const promote = (layers: Layers, paths?: readonly string[]) => {
  const live = Object.entries(liveMine(layers));
  const promoted = ([path]: [string, LayerEntry]) => paths === undefined || paths.includes(path);

  return {
    everyone: withEveryone(layers.everyone, {
      set: valuesOf(Object.fromEntries(live.filter(promoted))),
    }),
    me: Object.fromEntries(live.filter((entry) => !promoted(entry))),
  };
};

export const changedPaths = (before: LayerEntries, after: LayerEntries) =>
  sortedPaths([...Object.keys(before), ...Object.keys(after)]).filter(
    (path) => !sameEntry(entryAt(before, path), entryAt(after, path)),
  );

/** What a write over `stored` needs: the entries of `next` that differ (an unset key is null). */
export const changedEntries = (next: JsonObject, stored: JsonObject) =>
  Object.fromEntries(
    Object.entries(next).filter(([key, value]) => !sameJson(value, stored[key] ?? null)),
  );

const pick = (entries: LayerEntries, paths: readonly string[]) =>
  Object.fromEntries(Object.entries(entries).filter(([path]) => paths.includes(path)));

export const layerDelta = (before: LayerEntries, after: LayerEntries) => {
  const paths = changedPaths(before, after);

  return { after: pick(after, paths), before: pick(before, paths) };
};

/** A path changed again since is left as it is. */
export const undoPatch = (delta: LayerDelta, current: LayerEntries) => {
  const unchanged = changedPaths(delta.before, delta.after).filter((path) =>
    sameEntry(entryAt(current, path), entryAt(delta.after, path)),
  );

  return Object.fromEntries([
    ...Object.entries(current).filter(([path]) => !unchanged.includes(path)),
    ...Object.entries(pick(delta.before, unchanged)),
  ]);
};
