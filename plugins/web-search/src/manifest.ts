import { z } from "zod";

import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import type { SettingsOf } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  description:
    "Find records from the web: describe what you're looking for and new records are created from the pages that match, with their fields filled in.",
  icon: "globe",
  id: "web-search",
  name: "Web search",
  secrets: {
    exaApiKey: {
      description: "Semantic search from exa.ai.",
      env: "EXA_API_KEY",
      label: "Exa API key",
    },
    firecrawlApiKey: {
      description: "Keyword search from firecrawl.dev.",
      env: "FIRECRAWL_API_KEY",
      label: "Firecrawl API key",
    },
    parallelApiKey: {
      description: "Agent-ranked search from parallel.ai.",
      env: "PARALLEL_API_KEY",
      label: "Parallel API key",
    },
  },
  settings: z.object({
    maxQueries: z.number().int().min(1).max(8).default(4).meta({
      description: "How many search queries one Find records run plans and runs.",
      title: "Queries per run",
    }),
    maxResults: z.number().int().min(1).max(100).default(25).meta({
      description:
        "The most records one Find records run creates, and the most results Web search returns.",
      title: "Max results",
    }),
  }),
  tier: "default",
});

/** The workspace's settings as the plugin's code reads them (`ctx.settings`). */
export type WebSearchSettings = SettingsOf<typeof manifest>;
