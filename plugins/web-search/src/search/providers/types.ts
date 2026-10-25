export interface SearchCandidate {
  /** A short excerpt describing the page, when the provider returns one. */
  snippet: string | null;
  title: string | null;
  url: string;
}

export interface SearchOptions {
  limit: number;
  signal: AbortSignal;
}

export interface SearchProvider {
  /** Stable id shown as the result's attribution (`exa`, `parallel`, `firecrawl`, `gateway`). */
  id: string;
  search: (query: string, options: SearchOptions) => Promise<SearchCandidate[]>;
}
