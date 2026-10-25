/**
 * Plugin manifests: client-safe metadata every surface reads (settings UI, marketplace list,
 * readiness checks). A plugin's `src/manifest.ts` default-exports one.
 */

export type PluginCategory = "ai" | "data" | "agents" | "productivity" | "integrations";

interface SettingBase {
  description?: string;
  label: string;
}

export type SettingDescriptor =
  | (SettingBase & { default?: string; placeholder?: string; type: "string" })
  | (SettingBase & { default?: string; placeholder?: string; type: "text" })
  | (SettingBase & {
      default?: number;
      /** Whole numbers only (counts, limits): saving 2.5 is refused. */
      integer?: boolean;
      max?: number;
      min?: number;
      type: "number";
    })
  | (SettingBase & { default?: boolean; type: "boolean" })
  | (SettingBase & {
      default?: string;
      options: { label: string; value: string }[];
      type: "select";
    });

export interface SecretDescriptor {
  description?: string;
  /**
   * Deployment-wide fallback: when the workspace stores no value, the runtime reads this
   * environment variable. Lets a self-hoster configure a key once for every workspace.
   */
  env?: string;
  label: string;
}

export interface PluginManifest {
  category: PluginCategory;
  /** Installed and enabled for new workspaces. */
  defaultEnabled: boolean;
  description: string;
  /** Lucide icon name, kebab-case. */
  icon: string;
  /** Kebab-case, unique. Namespaces the plugin's field types, actions, jobs, kv and settings. */
  id: string;
  name: string;
  /** The plugin's features call models: it reports `needs_configuration` when AI isn't ready. */
  requiresAi?: boolean;
  /** At least one of these secrets (stored or env fallback) must be present to be ready. */
  requiresAnySecret?: string[];
  secrets: Record<string, SecretDescriptor>;
  settings: Record<string, SettingDescriptor>;
}

const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9-]*$/u;

/**
 * Declares a manifest. Validates at module load what the type can't express: the id format
 * (shared with the contract's `pluginIdSchema`) and that select defaults name a real option.
 */
export const definePluginManifest = <const TManifest extends PluginManifest>(
  manifest: TManifest,
): TManifest => {
  if (!PLUGIN_ID_PATTERN.test(manifest.id) || manifest.id.length > 60) {
    throw new Error(`Plugin id "${manifest.id}" must be kebab-case, at most 60 characters`);
  }
  for (const [key, setting] of Object.entries(manifest.settings)) {
    if (
      setting.type === "select" &&
      setting.default !== undefined &&
      !setting.options.some((option) => option.value === setting.default)
    ) {
      throw new Error(`Plugin "${manifest.id}" setting "${key}" defaults to a missing option`);
    }
  }
  return manifest;
};
