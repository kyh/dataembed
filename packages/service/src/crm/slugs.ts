/**
 * Slugs for objects and attributes: lowercase identifiers (`^[a-z][a-z0-9_]*$`, ≤ 63) that also
 * name managed tables and columns, so they must be valid unquoted-style Postgres identifiers.
 */

const MAX_SLUG_LENGTH = 63;
/** Room left for a `_<n>` suffix when de-duplicating. */
const MAX_BASE_LENGTH = 56;

/**
 * Turns a label into an identifier slug: "Annual revenue" → `annual_revenue`, "Café #1" →
 * `cafe_1`. A label that leaves nothing (or starts with a digit) gets `fallback` as a prefix.
 */
export const toSlug = (label: string, fallback: string) => {
  const slug = label
    .normalize("NFKD")
    .replaceAll(/[̀-ͯ]/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "_")
    .replaceAll(/^_+|_+$/gu, "")
    .slice(0, MAX_BASE_LENGTH)
    .replace(/_+$/u, "");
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

/** "deal_notes" / "dealNotes" → "Deal notes". */
export const humanize = (name: string) => {
  const words = name
    .replaceAll(/(?<=[a-z0-9])(?=[A-Z])/gu, " ")
    .replaceAll(/[_\-\s]+/gu, " ")
    .trim()
    .toLowerCase();
  return words === "" ? name : `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

/** A naive English singular for table-derived labels ("Companies" → "Company"). */
export const singularize = (plural: string) => {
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
