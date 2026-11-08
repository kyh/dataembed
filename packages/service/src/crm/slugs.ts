/**
 * Slugs for objects and attributes: lowercase identifiers (`^[a-z][a-z0-9_]*$`, ≤ 63), the shape
 * of an unquoted Postgres identifier.
 */

const MAX_SLUG_LENGTH = 63;
/** Room left for a `_<n>` suffix when de-duplicating. */
const MAX_BASE_LENGTH = 56;

/**
 * `text` in lowercase ASCII letters and digits, each run of anything else one `separator`, none
 * at either end ("Café Ünited!" → `cafe_united`). Decomposing to NFKD first separates a letter
 * from its diacritics, so the base letter stays ("café" → "cafe") instead of the pair going.
 */
export const asciiSlug = (text: string, separator: "_" | "-") =>
  text
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036F]/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, separator)
    .replaceAll(separator === "_" ? /^_+|_+$/gu : /^-+|-+$/gu, "");

/**
 * Turns a label into an identifier slug: "Annual revenue" → `annual_revenue`, "Café #1" →
 * `cafe_1`. A label that leaves nothing (or starts with a digit) gets `fallback` as a prefix.
 */
export const toSlug = (label: string, fallback: string) => {
  const slug = asciiSlug(label, "_").slice(0, MAX_BASE_LENGTH).replace(/_+$/u, "");
  if (slug === "") {
    return fallback;
  }
  return /^[a-z]/u.test(slug) ? slug : `${fallback}_${slug}`.slice(0, MAX_BASE_LENGTH);
};

/** `base`, else `base_2`, `base_3`, … — the first not in `taken`. */
export const uniqueSlug = (base: string, taken: ReadonlySet<string>) => {
  if (!taken.has(base)) {
    return base;
  }
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base.slice(0, MAX_SLUG_LENGTH - String(suffix).length - 1)}_${suffix}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
};

/** Plurals the suffix rules below get wrong. */
const IRREGULAR_PLURALS = new Map([
  ["children", "child"],
  ["men", "man"],
  ["people", "person"],
  ["women", "woman"],
]);

/** A naive English singular for table-derived labels ("Companies" → "Company", "People" → "Person"). */
export const singularize = (plural: string) => {
  const irregular = IRREGULAR_PLURALS.get(plural.toLowerCase());
  if (irregular !== undefined) {
    return plural.charAt(0) === plural.charAt(0).toUpperCase()
      ? `${irregular.charAt(0).toUpperCase()}${irregular.slice(1)}`
      : irregular;
  }
  if (/ies$/iu.test(plural)) {
    return `${plural.slice(0, -3)}y`;
  }
  if (/(?:ss|us|is)$/iu.test(plural)) {
    return plural;
  }
  if (/(?:ches|shes|sses|xes|zes)$/iu.test(plural)) {
    return plural.slice(0, -2);
  }
  if (/s$/iu.test(plural)) {
    return plural.slice(0, -1);
  }
  return plural;
};
