import { z } from "zod";

import type { SearchCandidate, SearchOptions, SearchProvider } from "./types";
import { withTimeout } from "./abort-signal";

const firecrawlResultSchema = z.object({
  url: z.string(),
  title: z.string().nullish(),
  markdown: z.string().nullish(),
});

// v2 returns `data` as a flat array by default, or keyed by source
// (`data.web`) when `sources` is set — accept both.
const firecrawlResponseSchema = z.object({
  data: z.union([
    z.array(firecrawlResultSchema),
    z.object({ web: z.array(firecrawlResultSchema).nullish() }),
  ]),
});

const MAX_CONTENT_CHARS = 8_000;

/**
 * Firecrawl search (https://docs.firecrawl.dev) — keyword SERP with the
 * result pages scraped to markdown inline, so verification can skip the
 * page fetch. Used when FIRECRAWL_API_KEY is set.
 */
export const createFirecrawlProvider = (apiKey: string): SearchProvider => ({
  id: "firecrawl",
  async search(query: string, options: SearchOptions): Promise<SearchCandidate[]> {
    const response = await fetch("https://api.firecrawl.dev/v2/search", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        limit: options.limit,
        scrapeOptions: { formats: ["markdown"] },
      }),
      signal: withTimeout(options.signal, 60_000),
    });

    if (!response.ok) {
      throw new Error(`Firecrawl search failed: ${response.status} ${await response.text()}`);
    }

    const parsed = firecrawlResponseSchema.parse(await response.json());
    const results = Array.isArray(parsed.data) ? parsed.data : (parsed.data.web ?? []);

    return results.slice(0, options.limit).map((result) => ({
      url: result.url,
      title: result.title ?? undefined,
      content: result.markdown?.slice(0, MAX_CONTENT_CHARS) ?? undefined,
    }));
  },
});
