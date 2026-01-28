import type { Category } from "./search-schema";
import type { MatchVerdict } from "@repo/db/drizzle-schema";

export type GeneratedSubquery = {
  query: string;
  reasoning?: string;
};

export type Criterion = {
  label: string;
  description: string;
  color: string;
};

const CRITERIA_COLORS = [
  "#3B82F6", // blue
  "#F97316", // orange
  "#10B981", // green
  "#8B5CF6", // purple
  "#EC4899", // pink
];

const CATEGORY_DEFAULT_CRITERIA: Record<Category, Criterion[]> = {
  people: [
    {
      label: "Name",
      description: "Full name of the person",
      color: CRITERIA_COLORS[0] ?? "#3B82F6",
    },
    {
      label: "Position",
      description: "Job title or role",
      color: CRITERIA_COLORS[1] ?? "#F97316",
    },
    {
      label: "Company",
      description: "Organization they work for",
      color: CRITERIA_COLORS[2] ?? "#10B981",
    },
    {
      label: "URL",
      description: "Profile or relevant link",
      color: CRITERIA_COLORS[3] ?? "#8B5CF6",
    },
  ],
  companies: [
    {
      label: "Name",
      description: "Company name",
      color: CRITERIA_COLORS[0] ?? "#3B82F6",
    },
    {
      label: "Description",
      description: "Brief company description",
      color: CRITERIA_COLORS[1] ?? "#F97316",
    },
    {
      label: "URL",
      description: "Company website",
      color: CRITERIA_COLORS[2] ?? "#10B981",
    },
    {
      label: "Industry",
      description: "Industry sector",
      color: CRITERIA_COLORS[3] ?? "#8B5CF6",
    },
  ],
  research: [
    {
      label: "Title",
      description: "Paper title",
      color: CRITERIA_COLORS[0] ?? "#3B82F6",
    },
    {
      label: "Authors",
      description: "Paper authors",
      color: CRITERIA_COLORS[1] ?? "#F97316",
    },
    {
      label: "Abstract",
      description: "Paper abstract or summary",
      color: CRITERIA_COLORS[2] ?? "#10B981",
    },
    {
      label: "URL",
      description: "Link to paper",
      color: CRITERIA_COLORS[3] ?? "#8B5CF6",
    },
  ],
  articles: [
    {
      label: "Title",
      description: "Article title",
      color: CRITERIA_COLORS[0] ?? "#3B82F6",
    },
    {
      label: "Source",
      description: "Publication source",
      color: CRITERIA_COLORS[1] ?? "#F97316",
    },
    {
      label: "Summary",
      description: "Article summary",
      color: CRITERIA_COLORS[2] ?? "#10B981",
    },
    {
      label: "URL",
      description: "Link to article",
      color: CRITERIA_COLORS[3] ?? "#8B5CF6",
    },
  ],
  posts: [
    {
      label: "Author",
      description: "Post author handle",
      color: CRITERIA_COLORS[0] ?? "#3B82F6",
    },
    {
      label: "Content",
      description: "Post content",
      color: CRITERIA_COLORS[1] ?? "#F97316",
    },
    {
      label: "URL",
      description: "Link to post",
      color: CRITERIA_COLORS[2] ?? "#10B981",
    },
    {
      label: "Date",
      description: "Post date",
      color: CRITERIA_COLORS[3] ?? "#8B5CF6",
    },
  ],
};

/**
 * Generate criteria for a search query based on category.
 * Uses default criteria for each category.
 * Can be extended to use LLM for more sophisticated criteria generation.
 */
export const generateCriteriaFromPrompt = (
  _prompt: string,
  category: Category = "articles",
): Criterion[] => {
  return CATEGORY_DEFAULT_CRITERIA[category];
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
  const normalized = query.replace(/[?!.]/g, " ").replace(/\s+/g, " ").trim();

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
