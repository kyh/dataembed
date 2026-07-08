import type { SearchProvider } from "./types";
import { createExaProvider } from "./exa-provider";
import { gatewayProvider } from "./gateway-provider";

export type { SearchCandidate, SearchOptions, SearchProvider, SearchProviderId } from "./types";

/**
 * Exa when EXA_API_KEY is set (better entity recall, inline page text),
 * otherwise search-grounded models via the AI Gateway (zero extra keys).
 */
export const getSearchProvider = (): SearchProvider => {
  const exaApiKey = process.env.EXA_API_KEY;
  return exaApiKey ? createExaProvider(exaApiKey) : gatewayProvider;
};
