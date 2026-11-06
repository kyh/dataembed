/**
 * Every bundled plugin's app entry, by id: `null` for a plugin with no UI of its own. The in-app
 * plugins (`IN_APP_PLUGIN_IDS`) are bound in apps/web, which adds them (`PLUGIN_APPS`).
 */
import aiEnrichApp from "@repo/plugin-ai-enrich/app";
import copilotApp from "@repo/plugin-copilot/app";
import coreFieldsApp from "@repo/plugin-core-fields/app";
import coreHomeApp from "@repo/plugin-core-home/app";
import coreNavApp from "@repo/plugin-core-nav/app";
import coreRecordApp from "@repo/plugin-core-record/app";
import kanbanApp from "@repo/plugin-kanban/app";
import postgresSourceApp from "@repo/plugin-postgres-source/app";
import type { PluginAppDefinition } from "@repo/plugin-sdk/app";
import webSearchApp from "@repo/plugin-web-search/app";

import type { BundledId, InAppPluginId } from "./manifests";

export const BUNDLED_APPS = {
  "ai-enrich": aiEnrichApp,
  copilot: copilotApp,
  "copilot-instructions": null,
  "core-fields": coreFieldsApp,
  "core-home": coreHomeApp,
  "core-nav": coreNavApp,
  "core-record": coreRecordApp,
  "crm-starter": null,
  kanban: kanbanApp,
  "managed-source": null,
  "postgres-source": postgresSourceApp,
  "web-search": webSearchApp,
} as const satisfies Record<Exclude<BundledId, InAppPluginId>, PluginAppDefinition | null>;
