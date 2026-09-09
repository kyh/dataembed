import { z } from "zod";

import type { SearchCandidate, SearchOptions, SearchProvider } from "./types";
import { withTimeout } from "./abort-signal";

const exaResultSchema = z.object({
  text: z.string().nullish(),
  title: z.string().nullish(),
  url: z.string(),
});

const exaResponseSchema = z.object({
  results: z.array(exaResultSchema),
});

/**
 * Exa semantic search (https://docs.exa.ai). Used when EXA_API_KEY is set.
 * Returns page text inline so verification can skip the page fetch.
 */
export const createExaProvider = (apiKey: string): SearchProvider => ({
  id: "exa",
  async search(query: string, options: SearchOptions): Promise<SearchCandidate[]> {
    const response = await fetch("https://api.exa.ai/search", {
      body: JSON.stringify({
        contents: { text: { maxCharacters: 8000 } },
        numResults: options.limit,
        query,
      }),
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
      },
      method: "POST",
      signal: withTimeout(options.signal, 30_000),
    });

    if (!response.ok) {
      throw new Error(`Exa search failed: ${response.status} ${await response.text()}`);
    }

    const parsed = exaResponseSchema.parse(await response.json());

    return parsed.results.map((result) => ({
      content: result.text ?? undefined,
      title: result.title ?? undefined,
      url: result.url,
    }));
  },
});
