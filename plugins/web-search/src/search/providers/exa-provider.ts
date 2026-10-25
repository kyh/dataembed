import { z } from "zod";

import { pluginKeyRejected, postJson } from "./http";
import type { SearchProvider } from "./types";

const exaResponseSchema = z.object({
  results: z.array(
    z.object({
      text: z.string().nullish(),
      title: z.string().nullish(),
      url: z.string(),
    }),
  ),
});

/** Characters of page text requested per result; only used as the snippet. */
const SNIPPET_CHARS = 600;

/** Exa neural search (https://docs.exa.ai): semantic matches for descriptive queries. */
export const createExaProvider = (apiKey: string): SearchProvider => ({
  id: "exa",
  label: "Exa",
  rejectedKey: pluginKeyRejected("Exa"),
  search: async (query, options) => {
    const response = await postJson({
      body: JSON.stringify({
        contents: { text: { maxCharacters: SNIPPET_CHARS } },
        numResults: options.limit,
        query,
      }),
      headers: { "x-api-key": apiKey },
      provider: "Exa",
      schema: exaResponseSchema,
      signal: options.signal,
      url: "https://api.exa.ai/search",
    });
    return response.results.map((result) => ({
      snippet: result.text ?? null,
      title: result.title ?? null,
      url: result.url,
    }));
  },
});
