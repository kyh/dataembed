const PLUGIN_LOAD_ERROR_CODES = [
  "invalid_manifest",
  "bad_settings_schema",
  "bad_options_schema",
  "bad_action_input",
  "duplicate_id",
  "unbound_contribution",
  "unknown_field_type",
  "bad_sample",
] as const;

export type PluginLoadErrorCode = (typeof PLUGIN_LOAD_ERROR_CODES)[number];

export class PluginLoadError extends Error {
  override name = "PluginLoadError";
  readonly code: PluginLoadErrorCode;

  constructor(code: PluginLoadErrorCode, pluginId: string, detail: string) {
    super(`Plugin "${pluginId}": ${detail} (${code})`);
    this.code = code;
  }
}
