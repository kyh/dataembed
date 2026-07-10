import { z } from "zod";

import type { SearchCandidate, SearchOptions, SearchProvider } from "./types";
import { withTimeout } from "./abort-signal";

const exaResultSchema = z.object({
  url: z.string(),
  title: z.string().nullish(),
  text: z.string().nullish(),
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
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
      },
      body: JSON.stringify({
        query,
        numResults: options.limit,
        contents: { text: { maxCharacters: 8_000 } },
      }),
      signal: withTimeout(options.signal, 30_000),
    });

    if (!response.ok) {
      throw new Error(`Exa search failed: ${response.status} ${await response.text()}`);
    }

    const parsed = exaResponseSchema.parse(await response.json());

    return parsed.results.map((result) => ({
      url: result.url,
      title: result.title ?? undefined,
      content: result.text ?? undefined,
    }));
  },
});
