import type { SearchOptions, SearchProvider } from "./types";
import { env } from "../../env";
import { normalizeUrl } from "../search-utils";
import { createExaProvider } from "./exa-provider";
import { createFirecrawlProvider } from "./firecrawl-provider";
import { gatewayProvider } from "./gateway-provider";
import { createParallelProvider } from "./parallel-provider";

export type { SearchCandidate, SearchOptions, SearchProvider } from "./types";

/**
 * Every provider with a configured key participates — different modalities
 * (semantic, agent-ranked, keyword+scrape, search-grounded LLM) surface
 * disjoint slices of the web. Gateway is always included: it needs only
 * AI_GATEWAY_API_KEY, which verification already requires.
 */
export const getSearchProviders = (): SearchProvider[] => {
  const providers: SearchProvider[] = [];

  const { EXA_API_KEY, PARALLEL_API_KEY, FIRECRAWL_API_KEY } = env;

  if (EXA_API_KEY) {
    providers.push(createExaProvider(EXA_API_KEY));
  }
  if (PARALLEL_API_KEY) {
    providers.push(createParallelProvider(PARALLEL_API_KEY));
  }
  if (FIRECRAWL_API_KEY) {
    providers.push(createFirecrawlProvider(FIRECRAWL_API_KEY));
  }

  providers.push(gatewayProvider);

  return providers;
};

export interface FusedCandidate {
  url: string;
  normalizedUrl: string;
  title?: string;
  /** Longest page text any provider returned inline. */
  content?: string;
  /** Which providers surfaced this URL, with their per-provider rank. */
  sources: { provider: string; rank: number }[];
  score: number;
}

export interface FanOutOutcome {
  candidates: FusedCandidate[];
  failures: { provider: string; error: string }[];
}

/** Standard RRF constant — dampens the gap between top ranks. */
const RRF_K = 60;

/**
 * Run one query against every configured provider concurrently and merge
 * the ranked lists with reciprocal rank fusion: score(url) = Σ 1/(k+rank).
 * A URL surfaced by several modalities outranks a single provider's top
 * hit, which is exactly the agreement signal we want when slots are capped.
 */
export const searchAllProviders = async (
  query: string,
  options: SearchOptions,
): Promise<FanOutOutcome> => {
  const providers = getSearchProviders();

  const settled = await Promise.allSettled(
    providers.map((provider) => provider.search(query, options)),
  );

  const failures: FanOutOutcome["failures"] = [];
  const merged = new Map<string, FusedCandidate>();

  for (const [providerIndex, outcome] of settled.entries()) {
    const provider = providers[providerIndex];
    if (!provider) {
      continue;
    }

    if (outcome.status === "rejected") {
      const error =
        outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      failures.push({ error, provider: provider.id });
      continue;
    }

    for (const [rank, candidate] of outcome.value.entries()) {
      const normalizedUrl = normalizeUrl(candidate.url);
      const existing = merged.get(normalizedUrl);

      if (existing) {
        existing.score += 1 / (RRF_K + rank);
        existing.sources.push({ provider: provider.id, rank });
        existing.title ??= candidate.title;
        if ((candidate.content?.length ?? 0) > (existing.content?.length ?? 0)) {
          existing.content = candidate.content;
        }
        continue;
      }

      merged.set(normalizedUrl, {
        content: candidate.content,
        normalizedUrl,
        score: 1 / (RRF_K + rank),
        sources: [{ provider: provider.id, rank }],
        title: candidate.title,
        url: candidate.url,
      });
    }
  }

  // oxlint-disable-next-line unicorn/no-array-sort -- sorting the spread copy in place is safe (nothing else holds it) and toSorted is out of reach: the shared tsconfig targets ES2022
  const candidates = [...merged.values()].sort((a, b) => b.score - a.score);

  return { candidates, failures };
};
