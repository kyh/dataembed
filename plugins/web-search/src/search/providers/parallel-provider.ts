import { z } from "zod";

import { pluginKeyRejected, postJson } from "./http";
import type { SearchProvider } from "./types";

const parallelResponseSchema = z.object({
  results: z.array(
    z.object({
      excerpts: z.array(z.string()).nullish(),
      title: z.string().nullish(),
      url: z.string(),
    }),
  ),
});

/**
 * Parallel Search (https://docs.parallel.ai): agent-oriented search with LLM-ranked results and
 * excerpts. Steered toward pages about one entity, which is what records are made from.
 */
export const createParallelProvider = (apiKey: string): SearchProvider => ({
  id: "parallel",
  label: "Parallel",
  rejectedKey: pluginKeyRejected("Parallel"),
  search: async (query, options) => {
    const response = await postJson({
      body: JSON.stringify({
        max_results: options.limit,
        objective:
          "Find pages dedicated to individual entities matching this search (official sites, product pages, profiles) rather than listicles or comparison articles.",
        search_queries: [query],
      }),
      headers: { "x-api-key": apiKey },
      provider: "Parallel",
      schema: parallelResponseSchema,
      signal: options.signal,
      url: "https://api.parallel.ai/v1/search",
    });
    return response.results.slice(0, options.limit).map((result) => ({
      snippet: result.excerpts?.join(" … ") ?? null,
      title: result.title ?? null,
      url: result.url,
    }));
  },
});
