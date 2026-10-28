/**
 * Config updates are patches (`views.update`, `attributes.update`): what a patch names replaces the
 * stored part, objects merging key by key all the way down, so `{ plugin: { prompt } }` keeps the
 * rest of a plugin's config; lists and values replace as a whole, and what a patch leaves out (or
 * sets to `undefined`) is kept. The caller validates the result with the config's full schema.
 */
/** A config as JSON, where a part a patch leaves out is `undefined`. */
export type ConfigValue =
  | boolean
  | null
  | number
  | string
  | undefined
  | readonly ConfigValue[]
  | ConfigObject;

/** A config object: its parts by name. */
export interface ConfigObject {
  readonly [part: string]: ConfigValue;
}

const isConfigObject = (value: ConfigValue): value is ConfigObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const mergeConfigPatch = (stored: ConfigValue, patch: ConfigValue): ConfigValue => {
  if (patch === undefined) {
    return stored;
  }
  if (!isConfigObject(stored) || !isConfigObject(patch)) {
    return patch;
  }
  const parts = new Set([...Object.keys(stored), ...Object.keys(patch)]);
  return Object.fromEntries(
    [...parts].map((part) => [part, mergeConfigPatch(stored[part], patch[part])]),
  );
};
