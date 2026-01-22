import type { MatchVerdict } from "@repo/db/drizzle-schema";

export type GeneratedSubquery = {
  query: string;
  reasoning?: string;
};

const STOP_WORDS = new Set([
  "and",
  "or",
  "for",
  "with",
  "the",
  "a",
  "an",
  "in",
  "to",
  "of",
  "on",
  "vs",
  "versus",
]);

/**
 * Generate a deterministic set of subqueries from an original question. The implementation
 * is intentionally simple so that it can be used during development and swapped out for
 * a more sophisticated prompt/LLM solution later without touching the persistence layer.
 */
export const generateSubqueries = (query: string): GeneratedSubquery[] => {
  const normalized = query
    .replace(/[?!.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) {
    return [];
  }

  const clauses = normalized
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const atomicParts = clauses.flatMap((clause) => {
    const segments = clause
      .split(/(?:\band\b|\bor\b|\bvs\.?\b|\bversus\b)/i)
      .map((segment) => segment.trim())
      .filter(Boolean);

    return segments.length > 0 ? segments : [clause];
  });

  const deduped = new Map<string, string>();

  atomicParts.forEach((part) => {
    const tokens = part
      .split(/\s+/)
      .map((token) => token.trim())
      .filter((token) => token && !STOP_WORDS.has(token.toLowerCase()));

    const normalizedPart = tokens.join(" ") || part;

    if (!deduped.has(normalizedPart.toLowerCase())) {
      deduped.set(normalizedPart.toLowerCase(), normalizedPart);
    }
  });

  return Array.from(deduped.values()).map((value) => ({
    query: value,
    reasoning: `Automatically generated from "${query}"`,
  }));
};

export const normalizeUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    if (parsed.hostname.startsWith("www.")) {
      parsed.hostname = parsed.hostname.slice(4);
    }
    return parsed.toString();
  } catch {
    return url;
  }
};

export const verdictToBoolean = (verdict: MatchVerdict) => {
  switch (verdict) {
    case "match":
      return true;
    case "no_match":
      return false;
    default:
      return undefined;
  }
};
