import aiFillServer from "@repo/plugin-ai-fill/server";
import copilotInstructionsServer from "@repo/plugin-copilot-instructions/server";
import salesSampleServer from "@repo/plugin-sales-sample/server";
import type { PluginServerDefinition } from "@repo/plugin-sdk/server";
import webSearchServer from "@repo/plugin-web-search/server";

import type { BundledId } from "./manifests";

export const BUNDLED_SERVERS = {
  "ai-fill": aiFillServer,
  copilot: null,
  "copilot-instructions": copilotInstructionsServer,
  "core-home": null,
  "core-nav": null,
  "core-record": null,
  "core-views": null,
  kanban: null,
  "postgres-source": null,
  "sales-sample": salesSampleServer,
  themes: null,
  "web-search": webSearchServer,
} as const satisfies Record<BundledId, PluginServerDefinition | null>;
