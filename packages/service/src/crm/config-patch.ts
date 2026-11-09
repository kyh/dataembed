// Objects merge key by key all the way down, so `{ plugin: { prompt } }` keeps the rest of a
// plugin's config; lists and values replace whole. The caller validates the result.
export type ConfigValue =
  | boolean
  | null
  | number
  | string
  | undefined
  | readonly ConfigValue[]
  | ConfigObject;

interface ConfigObject {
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
