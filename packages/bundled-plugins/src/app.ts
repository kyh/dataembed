/**
 * Every bundled plugin's app entry, by id: `null` for a plugin with no UI of its own. The in-app
 * plugins (`IN_APP_PLUGIN_IDS`) are bound in apps/web, which adds them (`PLUGIN_APPS`).
 */
import aiEnrichApp from "@repo/plugin-ai-enrich/app";
import postgresSourceApp from "@repo/plugin-postgres-source/app";
import type { PluginAppDefinition } from "@repo/plugin-sdk/app";
import webSearchApp from "@repo/plugin-web-search/app";

import type { BundledId, InAppPluginId } from "./manifests";

export const BUNDLED_APPS = {
  "ai-enrich": aiEnrichApp,
  copilot: null,
  "copilot-instructions": null,
  "core-fields": null,
  "core-home": null,
  "core-nav": null,
  "core-record": null,
  "crm-starter": null,
  kanban: null,
  "managed-source": null,
  "postgres-source": postgresSourceApp,
  "web-search": webSearchApp,
} as const satisfies Record<Exclude<BundledId, InAppPluginId>, PluginAppDefinition | null>;
