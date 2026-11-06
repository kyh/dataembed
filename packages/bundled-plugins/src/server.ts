/**
 * Every bundled plugin's server entry, by id: `null` for a plugin with no server code. The
 * service's registry is built from this and `BUNDLED_MANIFESTS` (`createPluginRegistry`). Server
 * only.
 */
import aiEnrichServer from "@repo/plugin-ai-enrich/server";
import copilotInstructionsServer from "@repo/plugin-copilot-instructions/server";
import coreFieldsServer from "@repo/plugin-core-fields/server";
import crmStarterServer from "@repo/plugin-crm-starter/server";
import type { PluginServerDefinition } from "@repo/plugin-sdk/server";
import webSearchServer from "@repo/plugin-web-search/server";

import type { BundledId } from "./manifests";

export const BUNDLED_SERVERS = {
  "ai-enrich": aiEnrichServer,
  copilot: null,
  "copilot-instructions": copilotInstructionsServer,
  "core-fields": coreFieldsServer,
  "core-home": null,
  "core-nav": null,
  "core-record": null,
  "core-views": null,
  "crm-starter": crmStarterServer,
  kanban: null,
  "managed-source": null,
  "postgres-source": null,
  "web-search": webSearchServer,
} as const satisfies Record<BundledId, PluginServerDefinition | null>;
