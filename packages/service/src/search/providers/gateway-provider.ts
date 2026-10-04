import { generateText } from "ai";

import type { SearchCandidate, SearchOptions, SearchProvider } from "./types";
import { SEARCH_QUERY_MODEL } from "../pipeline/models";
import { withTimeout } from "./abort-signal";

/**
 * Search via a search-grounded model on the AI Gateway (default
 * perplexity/sonar). Candidates come exclusively from the response's
 * cited sources — never from generated text — so URLs are real.
 */
export const gatewayProvider: SearchProvider = {
  id: "gateway",
  async search(query: string, options: SearchOptions): Promise<SearchCandidate[]> {
    const result = await generateText({
      abortSignal: withTimeout(options.signal, 60_000),
      model: SEARCH_QUERY_MODEL,
      prompt: `Find distinct, authoritative web pages relevant to this search. Strongly prefer pages dedicated to a single entity (official homepages, product pages, project repositories, profile pages) over listicles, comparison articles, or roundups. Cite every relevant source you find, up to ${options.limit}.\n\nSearch: ${query}`,
    });

    const seen = new Set<string>();
    const candidates: SearchCandidate[] = [];

    for (const source of result.sources) {
      if (source.sourceType !== "url") {
        continue;
      }
      if (seen.has(source.url)) {
        continue;
      }
      seen.add(source.url);
      candidates.push({ title: source.title, url: source.url });
      if (candidates.length >= options.limit) {
        break;
      }
    }

    return candidates;
  },
};
