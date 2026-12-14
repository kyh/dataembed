import type { BundledPluginSummary } from "@repo/contract/plugin/plugin-schema";

import { pluginStatusOf } from "./availability.ts";
import type { InstallationState } from "./installation-store.ts";
import { inputJsonSchema } from "./json-schema.ts";
import { effectiveSettings } from "./plugin-settings.ts";
import type { LoadedPlugin } from "./registry.ts";

export const toPluginSummary = (plugin: LoadedPlugin, installation: InstallationState) => {
  const { manifest } = plugin;

  return {
    actions: [...plugin.actions.values()].map(({ summary }) => summary),
    category: manifest.category,
    contributions: plugin.contributions,
    description: manifest.description,
    icon: manifest.icon,
    id: manifest.id,
    name: manifest.name,
    origin: "bundled",
    settings: {
      schema: inputJsonSchema(manifest.settings),
      values: effectiveSettings(manifest, installation.settings),
    },
    status: pluginStatusOf(manifest, installation.enabled),
    tier: manifest.tier,
  } satisfies BundledPluginSummary;
};
