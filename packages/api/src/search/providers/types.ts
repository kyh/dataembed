export type SearchCandidate = {
  url: string;
  title?: string;
  snippet?: string;
  /** Page text when the provider returns it (Exa) — skips the page fetch. */
  content?: string;
};

export type SearchProviderId = "gateway" | "exa";

export type SearchOptions = {
  limit: number;
  signal?: AbortSignal;
};

export interface SearchProvider {
  readonly id: SearchProviderId;
  search(query: string, options: SearchOptions): Promise<SearchCandidate[]>;
}
