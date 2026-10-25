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
  /** Where a person fixes the provider's key, named in the rejected-key message. */
  keyLocation: string;
  /** The provider's name in messages people read ("Exa"). */
  label: string;
  search: (query: string, options: SearchOptions) => Promise<SearchCandidate[]>;
}
