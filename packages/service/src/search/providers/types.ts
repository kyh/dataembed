export interface SearchCandidate {
  url: string;
  title?: string;
  /** Page text when the provider returns it (Exa) — skips the page fetch. */
  content?: string;
}

export interface SearchOptions {
  limit: number;
  signal?: AbortSignal;
}

export interface SearchProvider {
  /** Stable identifier stored on searchResultSources for attribution. */
  readonly id: string;
  search: (query: string, options: SearchOptions) => Promise<SearchCandidate[]>;
}
