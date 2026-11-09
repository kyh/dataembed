// Client-safe: the manifest checks run in the browser too.
const PLUGIN_LOAD_ERROR_CODES = [
  /** A bad plugin or local id, an empty `when` list, or a server entry with another manifest. */
  "invalid_manifest",
  /** Settings don't parse {} or have no JSON Schema. */
  "bad_settings_schema",
  /** Panel options don't parse {}; options lack JSON Schema or nest or default an attributeRef. */
  "bad_options_schema",
  /** A plugin id; a local id within its kind; a full id across plugins; a bind; an action id. */
  "duplicate_id",
  /** A non-core plugin declaring a field type: field types are core's. */
  "core_only",
  /** Declared, never bound on the server (field type, sample). */
  "unbound_contribution",
  /** Bound on the server, never declared (reachable only through the erased API in tests). */
  "undeclared_binding",
  /** when.attributeTypes or an attributeRef's types name no registered field type. */
  "unknown_field_type",
  /** A sample whose binding names a table it doesn't declare, or a view type no plugin declares. */
  "bad_sample",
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
