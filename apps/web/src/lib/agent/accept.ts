/**
 * RFC 9110 §12.5.1 negotiation (https://acceptmarkdown.com/recipes/nextjs). Framework-free on
 * purpose: proxy code can't be exercised in a unit test.
 */

const PRODUCED_MEDIA_TYPES = ["text/html", "text/markdown"] as const;

type ProducedMediaType = (typeof PRODUCED_MEDIA_TYPES)[number];

export const MARKDOWN_CONTENT_TYPE = "text/markdown; charset=utf-8";

interface AcceptEntry {
  range: string;
  /** Quality factor, clamped to [0, 1]. `0` is an explicit rejection. */
  quality: number;
  /** Full wildcard = 0, `type/*` = 1, `type/subtype` = 2. Higher wins regardless of q. */
  specificity: number;
  position: number;
}

const parseQuality = (parameters: string[]): number => {
  for (const parameter of parameters) {
    const [name, value] = parameter.split("=").map((part) => part.trim());
    if (name?.toLowerCase() !== "q") {
      continue;
    }
    const parsed = Number(value);
    if (Number.isNaN(parsed)) {
      continue;
    }
    return Math.max(0, Math.min(1, parsed));
  }
  return 1;
};

const specificityOf = (range: string): number => {
  if (range === "*/*") {
    return 0;
  }
  if (range.endsWith("/*")) {
    return 1;
  }
  return 2;
};

const parseAcceptHeader = (header: string): AcceptEntry[] =>
  header
    .split(",")
    .map((raw, position) => {
      const parts = raw
        .trim()
        .split(";")
        .map((part) => part.trim());
      const range = (parts[0] ?? "").toLowerCase();
      return {
        position,
        quality: parseQuality(parts.slice(1)),
        range,
        specificity: specificityOf(range),
      };
    })
    .filter((entry) => entry.range.includes("/"));

const rangeMatches = (range: string, candidate: string): boolean => {
  if (range === "*/*") {
    return true;
  }
  if (range.endsWith("/*")) {
    return candidate.startsWith(range.slice(0, -1));
  }
  return range === candidate;
};

/** Specificity outranks quality, so a wildcard after `text/html;q=0` can't resurrect HTML. */
const bestMatchFor = (entries: AcceptEntry[], candidate: string): AcceptEntry | null => {
  let best: AcceptEntry | null = null;
  for (const entry of entries) {
    if (!rangeMatches(entry.range, candidate)) {
      continue;
    }
    if (
      best === null ||
      entry.specificity > best.specificity ||
      (entry.specificity === best.specificity && entry.position < best.position)
    ) {
      best = entry;
    }
  }
  return best;
};

/**
 * `null` (a 406) only when the client accepts nothing we produce; a missing or unparseable header
 * means "no constraint", so HTML.
 */
export const negotiateMediaType = (header: string | null): ProducedMediaType | null => {
  if (!header?.trim()) {
    return "text/html";
  }

  const entries = parseAcceptHeader(header);
  if (entries.length === 0) {
    return "text/html";
  }

  let chosen: ProducedMediaType | null = null;
  let chosenQuality = -1;
  let chosenPosition = Number.POSITIVE_INFINITY;

  for (const candidate of PRODUCED_MEDIA_TYPES) {
    const match = bestMatchFor(entries, candidate);
    if (match === null || match.quality <= 0) {
      continue;
    }
    if (
      match.quality > chosenQuality ||
      (match.quality === chosenQuality && match.position < chosenPosition)
    ) {
      chosen = candidate;
      chosenQuality = match.quality;
      chosenPosition = match.position;
    }
  }

  return chosen;
};

/** A plain `set` would drop Next's RSC vary tokens and let a CDN serve a flight payload as HTML. */
export const withVaryAccept = (existing: string | null): string => {
  if (!existing?.trim()) {
    return "Accept";
  }
  const tokens = existing
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean);
  if (tokens.some((token) => token.toLowerCase() === "accept")) {
    return tokens.join(", ");
  }
  return [...tokens, "Accept"].join(", ");
};

/** Body for a 406, per RFC 9110's recommendation to list what is available. */
export const notAcceptableBody = (requested: string | null): string =>
  [
    "This resource is available in:",
    ...PRODUCED_MEDIA_TYPES.map((type) => `- ${type}`),
    "",
    `You requested: ${requested ?? "(no Accept header)"}`,
    "",
  ].join("\n");
