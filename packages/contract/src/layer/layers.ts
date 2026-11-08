/**
 * Resolving and writing layers (`./layer-schema`), pure. No revisions and no compare-and-set:
 * the last write to a path wins, and undo goes through the activity log (`undoPatch`).
 */
import type { JsonValue } from "../crm/value-schema";
import { isJsonObject } from "../crm/value-schema";
import type {
  LayerChange,
  LayerDelta,
  LayerEntry,
  LayerFields,
  LayerInfo,
  Layers,
  LayerValues,
} from "./layer-schema";

// Code-unit order, not localeCompare: collation can rank distinct keys equal, leaving their order
// to the input's.
const byCodeUnit = (a: string, b: string) => Number(a > b) - Number(a < b);

const sortedKeys = (value: JsonValue): JsonValue => {
  if (Array.isArray(value)) {
    return value.map(sortedKeys);
  }
  if (!isJsonObject(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => byCodeUnit(a, b))
      .map(([key, nested]) => [key, sortedKeys(nested)]),
  );
};

/** JSON with every object's keys sorted: Postgres jsonb hands objects back in its own key order. */
export const canonicalJson = (value: JsonValue) => JSON.stringify(sortedKeys(value));

/** Whether two values, either possibly absent, are the same JSON. Absent is not null. */
const sameJson = (a: JsonValue | undefined, b: JsonValue | undefined) =>
  a === undefined || b === undefined ? a === b : canonicalJson(a) === canonicalJson(b);

const entryAt = (fields: LayerFields, path: string): LayerEntry | undefined =>
  Object.hasOwn(fields, path) ? fields[path] : undefined;

const sameEntry = (a: LayerEntry | undefined, b: LayerEntry | undefined) =>
  a === undefined || b === undefined
    ? a === b
    : sameJson(a.value, b.value) && sameJson(a.base, b.base);

const sortedPaths = (paths: Iterable<string>) => [...new Set(paths)].toSorted(byCodeUnit);

/** A keyed field path: `column:<attributeId>`, `section:<sectionId>`. */
export const keyedPath = (name: string, key: string) => `${name}:${key}`;

/** The key of a path kept under `name` (`keyOf("column:a1", "column")` is "a1"); else null. */
export const keyOf = (path: string, name: string) =>
  path.startsWith(`${name}:`) ? path.slice(name.length + 1) : null;

/** Each path's value, without its entry's base. */
export const valuesOf = (fields: LayerFields): LayerValues =>
  Object.fromEntries(Object.entries(fields).map(([path, entry]) => [path, entry.value]));

/** The Just-me entries in force: those whose base is still what Everyone holds there. */
export const liveMine = ({ everyone, me }: Layers): LayerFields =>
  Object.fromEntries(
    Object.entries(me).filter(([path, entry]) =>
      sameJson(entry.base, entryAt(everyone, path)?.value),
    ),
  );

/** The values in force for the viewer: Everyone's, then their live Just-me ones. */
export interface ResolvedFields {
  fields: LayerValues;
  /** The paths whose value is the viewer's own. */
  mine: string[];
}

export const resolveFields = (layers: Layers): ResolvedFields => {
  const live = liveMine(layers);
  return {
    fields: { ...valuesOf(layers.everyone), ...valuesOf(live) },
    mine: sortedPaths(Object.keys(live)),
  };
};

export const layerInfoOf = (layers: Layers): LayerInfo => ({
  customized: Object.keys(layers.everyone).length > 0,
  mine: resolveFields(layers).mine,
});

const keptBy = (fields: LayerFields, { reset = [], set = {} }: LayerChange) =>
  Object.entries(fields).filter(([path]) => !reset.includes(path) && !Object.hasOwn(set, path));

/**
 * The Just-me layer after `change`: each value set records the Everyone value it is set over, one
 * equal to Everyone's is dropped (it inherits), and stale entries are pruned.
 */
export const withMine = (layers: Layers, change: LayerChange): LayerFields => {
  const written = Object.entries(change.set ?? {}).flatMap(
    ([path, value]): [string, LayerEntry][] => {
      const base = entryAt(layers.everyone, path)?.value;
      if (sameJson(value, base)) {
        return [];
      }
      return [[path, base === undefined ? { value } : { base, value }]];
    },
  );
  return Object.fromEntries([...keptBy(liveMine(layers), change), ...written]);
};

/** The Everyone layer after `change`. */
export const withEveryone = (everyone: LayerFields, change: LayerChange): LayerFields =>
  Object.fromEntries([
    ...keptBy(everyone, change),
    ...Object.entries(change.set ?? {}).map(([path, value]) => [path, { value }]),
  ]);

/**
 * "Save for everyone": the viewer's live Just-me values at `paths` (all of them when omitted)
 * become Everyone's and leave Just-me. Stale entries are pruned.
 */
export const promote = (layers: Layers, paths?: readonly string[]): Layers => {
  const live = Object.entries(liveMine(layers));
  const promoted = ([path]: [string, LayerEntry]) => paths === undefined || paths.includes(path);
  return {
    everyone: withEveryone(layers.everyone, {
      set: valuesOf(Object.fromEntries(live.filter(promoted))),
    }),
    me: Object.fromEntries(live.filter((entry) => !promoted(entry))),
  };
};

/** The paths whose entry differs between two versions of a layer. */
export const changedPaths = (before: LayerFields, after: LayerFields): string[] =>
  sortedPaths([...Object.keys(before), ...Object.keys(after)]).filter(
    (path) => !sameEntry(entryAt(before, path), entryAt(after, path)),
  );

const pick = (fields: LayerFields, paths: readonly string[]): LayerFields =>
  Object.fromEntries(Object.entries(fields).filter(([path]) => paths.includes(path)));

/** What a write changed, for the activity log: the changed paths' entries before and after. */
export const layerDelta = (before: LayerFields, after: LayerFields): LayerDelta => {
  const paths = changedPaths(before, after);
  return { after: pick(after, paths), before: pick(before, paths) };
};

export interface UndonePatch {
  fields: LayerFields;
  /** The paths changed again since, left as they are now. */
  skipped: string[];
}

/**
 * The layer with `delta` undone: each path it changed returns to its entry before, unless the
 * path changed again since.
 */
export const undoPatch = (delta: LayerDelta, current: LayerFields): UndonePatch => {
  const paths = changedPaths(delta.before, delta.after);
  const unchanged = paths.filter((path) =>
    sameEntry(entryAt(current, path), entryAt(delta.after, path)),
  );
  return {
    fields: Object.fromEntries([
      ...Object.entries(current).filter(([path]) => !unchanged.includes(path)),
      ...Object.entries(pick(delta.before, unchanged)),
    ]),
    skipped: paths.filter((path) => !unchanged.includes(path)),
  };
};
