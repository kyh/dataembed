// The shape of an unquoted Postgres identifier.
import { asciiSlug } from "@repo/contract/text";

const MAX_SLUG_LENGTH = 63;
/** Room left for a `_<n>` suffix when de-duplicating. */
const MAX_BASE_LENGTH = 56;

export const toSlug = (label: string, fallback: string) => {
  const slug = asciiSlug(label, "_").slice(0, MAX_BASE_LENGTH).replace(/_+$/u, "");
  if (slug === "") {
    return fallback;
  }
  return /^[a-z]/u.test(slug) ? slug : `${fallback}_${slug}`.slice(0, MAX_BASE_LENGTH);
};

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
