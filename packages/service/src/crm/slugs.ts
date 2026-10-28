/**
 * Slugs for objects and attributes: lowercase identifiers (`^[a-z][a-z0-9_]*$`, ≤ 63) that also
 * name managed tables and columns, so they must be valid unquoted-style Postgres identifiers.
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

/** Postgres system columns every table has: no managed column can be named like one. */
export const POSTGRES_SYSTEM_COLUMNS: ReadonlySet<string> = new Set([
  "cmax",
  "cmin",
  "ctid",
  "tableoid",
  "xmax",
  "xmin",
]);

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

/** How many tries a create with a derived slug gets in all (each skips the slugs lost so far). */
const DERIVED_SLUG_ATTEMPTS = 5;

/** One create attempt: what it made, or the slug a concurrent create claimed first. */
export type SlugAttempt<T> = { result: T; taken: null } | { result: null; taken: string };

/**
 * Runs a create until it claims a slug. An explicit slug gets one try (the caller reports the
 * CONFLICT); a derived one ("Score" → `score`) is retried while concurrent creates keep claiming
 * it, each try skipping every slug lost so far (`score`, then `score_2`, …), up to
 * `DERIVED_SLUG_ATTEMPTS` tries.
 */
export const createWithSlug = async <T>(
  explicit: boolean,
  attempt: (skipSlugs: ReadonlySet<string>) => Promise<SlugAttempt<T>>,
): Promise<SlugAttempt<T>> => {
  const lost = new Set<string>();
  let outcome = await attempt(lost);
  const tries = explicit ? 1 : DERIVED_SLUG_ATTEMPTS;
  for (let tried = 1; outcome.taken !== null && tried < tries; tried += 1) {
    lost.add(outcome.taken);
    outcome = await attempt(new Set(lost));
  }
  return outcome;
};

/** "deal_notes" / "dealNotes" → "Deal notes". */
export const humanize = (name: string) => {
  const words = name
    .replaceAll(/(?<=[a-z0-9])(?=[A-Z])/gu, " ")
    .replaceAll(/[_\-\s]+/gu, " ")
    .trim()
    .toLowerCase();
  return words === "" ? name : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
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
