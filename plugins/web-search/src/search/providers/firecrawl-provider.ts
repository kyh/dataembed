import { z } from "zod";

import { pluginKeyRejected, postJson } from "./http";
import type { SearchProvider } from "./types";

const firecrawlResultSchema = z.object({
  description: z.string().nullish(),
  title: z.string().nullish(),
  url: z.string(),
});

// v2 returns `data` as a flat array, or keyed by source (`data.web`) when `sources` is set.
const firecrawlResponseSchema = z.object({
  data: z.union([
    z.array(firecrawlResultSchema),
    z.object({ web: z.array(firecrawlResultSchema).nullish() }),
  ]),
});

/**
 * Firecrawl search (https://docs.firecrawl.dev): a keyword SERP. Pages aren't scraped here;
 * the extract step reads them through the runtime's guarded fetch.
 */
export const createFirecrawlProvider = (apiKey: string): SearchProvider => ({
  id: "firecrawl",
  label: "Firecrawl",
  rejectedKey: pluginKeyRejected("Firecrawl"),
  search: async (query, options) => {
    const response = await postJson({
      body: JSON.stringify({ limit: options.limit, query }),
      headers: { authorization: `Bearer ${apiKey}` },
      provider: "Firecrawl",
      schema: firecrawlResponseSchema,
      signal: options.signal,
      url: "https://api.firecrawl.dev/v2/search",
    });
    const results = Array.isArray(response.data) ? response.data : (response.data.web ?? []);
    return results.slice(0, options.limit).map((result) => ({
      snippet: result.description ?? null,
      title: result.title ?? null,
      url: result.url,
    }));
  },
});
