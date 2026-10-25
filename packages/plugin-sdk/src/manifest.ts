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
  | (SettingBase & { default?: number; max?: number; min?: number; type: "number" })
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

export const definePluginManifest = <const TManifest extends PluginManifest>(
  manifest: TManifest,
): TManifest => manifest;
