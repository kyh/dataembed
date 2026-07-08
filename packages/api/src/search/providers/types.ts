export type SearchCandidate = {
  url: string;
  title?: string;
  /** Page text when the provider returns it (Exa) — skips the page fetch. */
  content?: string;
};

export type SearchOptions = {
  limit: number;
  signal?: AbortSignal;
};

export interface SearchProvider {
  search(query: string, options: SearchOptions): Promise<SearchCandidate[]>;
}
