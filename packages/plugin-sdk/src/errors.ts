/**
 * Why a plugin failed to load: what the compiler can't see in a manifest or its bindings. Slots,
 * icons, where a `when` may go and which secrets `requiresAnySecret` names are typed, so they are
 * type errors, not load errors. Client-safe: the manifest checks run in the browser too.
 */
export const PLUGIN_LOAD_ERROR_CODES = [
  /**
   * A plugin or local id that isn't kebab/snake case, an empty when.attributeTypes, or a server
   * entry whose manifest isn't the one listed.
   */
  "invalid_manifest",
  /** Settings don't parse {} or have no JSON Schema. */
  "bad_settings_schema",
  /**
   * Panel options don't parse {}; any options have no JSON Schema or misuse attributeRef (nested;
   * a single ref defaulted).
   */
  "bad_options_schema",
  /** A plugin id; a local id within its kind; a full id across plugins; a bind; an action or job id. */
  "duplicate_id",
  /** A non-core plugin declaring column storage. */
  "core_only",
  /** Declared, never bound on the server (field type, template). */
  "unbound_contribution",
  /** Bound on the server, never declared (reachable only through the erased API in tests). */
  "undeclared_binding",
  /** A field type's cellAction names no action of its plugin. */
  "unknown_action",
  /** when.attributeTypes or an attributeRef's types name no registered field type. */
  "unknown_field_type",
  /**
   * A template: bound objects ≠ declared slugs, duplicate slug, object name or field label (a
   * system column's included), forward/unknown reference, non-column type, unknown field, view
   * type or row key.
   */
  "bad_template",
] as const;
export type PluginLoadErrorCode = (typeof PLUGIN_LOAD_ERROR_CODES)[number];

export class PluginLoadError extends Error {
  override name = "PluginLoadError";
  readonly code: PluginLoadErrorCode;
  readonly pluginId: string;

  constructor(code: PluginLoadErrorCode, pluginId: string, detail: string) {
    super(`Plugin "${pluginId}": ${detail} (${code})`);
    this.code = code;
    this.pluginId = pluginId;
  }
}
