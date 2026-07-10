import { z } from "zod";

import type { SearchCandidate, SearchOptions, SearchProvider } from "./types";
import { withTimeout } from "./abort-signal";

const parallelResultSchema = z.object({
  url: z.string(),
  title: z.string().nullish(),
  excerpts: z.array(z.string()).nullish(),
});

const parallelResponseSchema = z.object({
  results: z.array(parallelResultSchema),
});

/**
 * Excerpts are extended but still partial page text. Below this combined
 * length we leave content unset so verification fetches the full page
 * instead of judging criteria against fragments.
 */
const MIN_EXCERPT_CONTENT_CHARS = 2_000;

/**
 * Parallel Search API (https://docs.parallel.ai) — agent-oriented web
 * search returning LLM-ranked results with extended excerpts. Used when
 * PARALLEL_API_KEY is set.
 */
export const createParallelProvider = (apiKey: string): SearchProvider => ({
  id: "parallel",
  async search(query: string, options: SearchOptions): Promise<SearchCandidate[]> {
    const response = await fetch("https://api.parallel.ai/v1/search", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify({
        objective: `Find pages dedicated to individual entities matching this search — official sites, product pages, repositories, profiles — rather than listicles or comparison articles.`,
        search_queries: [query],
        max_results: options.limit,
      }),
      signal: withTimeout(options.signal, 30_000),
    });

    if (!response.ok) {
      throw new Error(`Parallel search failed: ${response.status} ${await response.text()}`);
    }

    const parsed = parallelResponseSchema.parse(await response.json());

    return parsed.results.slice(0, options.limit).map((result) => {
      const content = (result.excerpts ?? []).join("\n\n");
      return {
        url: result.url,
        title: result.title ?? undefined,
        content: content.length >= MIN_EXCERPT_CONTENT_CHARS ? content : undefined,
      };
    });
  },
});
