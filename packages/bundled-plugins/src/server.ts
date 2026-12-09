import aiFillServer from "@repo/plugin-ai-fill/server";
import salesSampleServer from "@repo/plugin-sales-sample/server";
import type { PluginServerDefinition } from "@repo/plugin-sdk/server";
import webSearchServer from "@repo/plugin-web-search/server";

import type { BundledId } from "./manifests.ts";

export const BUNDLED_SERVERS = {
  "ai-fill": aiFillServer,
  copilot: null,
  "core-home": null,
  "core-nav": null,
  "core-record": null,
  "core-views": null,
  kanban: null,
  "postgres-source": null,
  "sales-sample": salesSampleServer,
  "web-search": webSearchServer,
} as const satisfies Record<BundledId, PluginServerDefinition | null>;
