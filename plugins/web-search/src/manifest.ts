import { definePluginManifest } from "@repo/plugin-sdk/manifest";

export const manifest = definePluginManifest({
  category: "data",
  defaultEnabled: true,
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
  settings: {
    maxQueries: {
      default: 4,
      description: "How many search queries one Find records run plans and runs.",
      integer: true,
      label: "Queries per run",
      max: 8,
      min: 1,
      type: "number",
    },
    maxResults: {
      default: 25,
      description:
        "The most records one Find records run creates, and the most results Web search returns.",
      integer: true,
      label: "Max results",
      max: 100,
      min: 1,
      type: "number",
    },
  },
});

export default manifest;
