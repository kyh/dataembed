import { z } from "zod";

import type { SearchCandidate, SearchOptions, SearchProvider } from "./types";
import { withTimeout } from "./abort-signal";

const firecrawlResultSchema = z.object({
  markdown: z.string().nullish(),
  title: z.string().nullish(),
  url: z.string(),
});

// v2 returns `data` as a flat array by default, or keyed by source
// (`data.web`) when `sources` is set — accept both.
const firecrawlResponseSchema = z.object({
  data: z.union([
    z.array(firecrawlResultSchema),
    z.object({ web: z.array(firecrawlResultSchema).nullish() }),
  ]),
});

const MAX_CONTENT_CHARS = 8000;

/**
 * Firecrawl search (https://docs.firecrawl.dev) — keyword SERP with the
 * result pages scraped to markdown inline, so verification can skip the
 * page fetch. Used when FIRECRAWL_API_KEY is set.
 */
export const createFirecrawlProvider = (apiKey: string): SearchProvider => ({
  id: "firecrawl",
  async search(query: string, options: SearchOptions): Promise<SearchCandidate[]> {
    const response = await fetch("https://api.firecrawl.dev/v2/search", {
      body: JSON.stringify({
        limit: options.limit,
        query,
        scrapeOptions: { formats: ["markdown"] },
      }),
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      method: "POST",
      signal: withTimeout(options.signal, 60_000),
    });

    if (!response.ok) {
      throw new Error(`Firecrawl search failed: ${response.status} ${await response.text()}`);
    }

    const parsed = firecrawlResponseSchema.parse(await response.json());
    const results = Array.isArray(parsed.data) ? parsed.data : (parsed.data.web ?? []);

    return results.slice(0, options.limit).map((result) => ({
      content: result.markdown?.slice(0, MAX_CONTENT_CHARS) ?? undefined,
      title: result.title ?? undefined,
      url: result.url,
    }));
  },
});
