import { definePluginManifest } from "@repo/plugin-sdk/manifest";
import { z } from "zod";

import { MAX_LIMIT } from "./find-records/input.ts";

export const manifest = definePluginManifest({
  category: "data",
  description:
    "Find records from the web: describe what you're looking for and new records are created from the pages that match, with their fields filled in.",
  icon: "globe",
  id: "web-search",
  name: "Web search",
  requiresAi: true,
  settings: z.object({
    maxResults: z.number().int().min(1).max(MAX_LIMIT).default(25).meta({
      description: "The most records one Find records job creates.",
      title: "Max results",
    }),
  }),
  tier: "default",
});
