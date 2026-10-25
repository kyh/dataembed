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
  /** The provider's name in messages people read ("Exa"). */
  label: string;
  /**
   * What people read when the provider rejects its credentials, naming who fixes them and where
   * ("Exa rejected the API key — update it in Settings → Plugins").
   */
  rejectedKey: string;
  search: (query: string, options: SearchOptions) => Promise<SearchCandidate[]>;
}
