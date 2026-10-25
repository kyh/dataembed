import { z } from "zod";

import type { SearchCandidate } from "./providers/types";
import { hostKey, normalizeUrl, pageKey } from "./url";

/** Standard reciprocal-rank-fusion constant: dampens the gap between top ranks. */
export const RRF_K = 60;

const SNIPPET_MAX_CHARS = 300;

/** One provider's ranked answer to one query. */
export interface RankedList {
  provider: string;
  results: SearchCandidate[];
}

export const fusedResultSchema = z.object({
  /** Dedupe identity: `pageKey` of the URL, or its host when results are keyed by site. */
  key: z.string(),
  /** Providers that surfaced it, in the order they were merged. */
  providers: z.array(z.string()),
  score: z.number(),
  snippet: z.string().nullable(),
  title: z.string().nullable(),
  url: z.string(),
});
export type FusedResult = z.infer<typeof fusedResultSchema>;

export interface FuseOptions {
  /** `page` keeps one result per page (default); `site` keeps one per host. */
  keyBy?: "page" | "site";
}

const resultKey = (url: string, keyBy: "page" | "site"): string | null =>
  keyBy === "site" ? hostKey(url) : pageKey(url);

const clip = (text: string | null): string | null => {
  const trimmed = text?.replaceAll(/\s+/gu, " ").trim() ?? "";
  return trimmed.length > 0 ? trimmed.slice(0, SNIPPET_MAX_CHARS) : null;
};

/**
 * Merges ranked lists into `existing` with reciprocal rank fusion: score(url) = Σ 1/(k + rank),
 * rank starting at 1. A URL several providers (or queries) agree on outranks any single list's
 * top hit. Additive, so results can be fused one query at a time across job steps. Returns a
 * new array sorted by score, best first; the input is not modified.
 */
export const fuseRankedLists = (
  existing: readonly FusedResult[],
  lists: readonly RankedList[],
  options: FuseOptions = {},
): FusedResult[] => {
  const keyBy = options.keyBy ?? "page";
  const merged = new Map(existing.map((result) => [result.key, { ...result }]));

  for (const list of lists) {
    const seenInList = new Set<string>();
    for (const [index, candidate] of list.results.entries()) {
      const url = normalizeUrl(candidate.url);
      const key = url ? resultKey(url, keyBy) : null;
      if (!url || !key) {
        continue;
      }
      // A list contributes once per key: its best rank for that page or site.
      if (seenInList.has(key)) {
        continue;
      }
      seenInList.add(key);
      const contribution = 1 / (RRF_K + index + 1);
      const current = merged.get(key);
      if (current) {
        current.score += contribution;
        if (!current.providers.includes(list.provider)) {
          current.providers = [...current.providers, list.provider];
        }
        current.title ??= clip(candidate.title);
        current.snippet ??= clip(candidate.snippet);
        continue;
      }
      merged.set(key, {
        key,
        providers: [list.provider],
        score: contribution,
        snippet: clip(candidate.snippet),
        title: clip(candidate.title),
        url,
      });
    }
  }

  return [...merged.values()].toSorted((a, b) => b.score - a.score);
};
