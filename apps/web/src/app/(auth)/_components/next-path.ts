// Only same-origin paths are safe post-auth targets. Resolving against a
// dummy origin catches protocol-relative ("//evil.com") and backslash
// ("/\\evil.com", which WHATWG normalizes to "//evil.com") payloads that a
// naive startsWith("/") check lets through.
const SAME_ORIGIN = "http://localhost";

export const DEFAULT_NEXT_PATH = "/websets";

/**
 * One value out of Next's `searchParams`. A repeated query key
 * (`?next=/a&next=/b`) arrives as an array, so every read has to narrow before
 * reaching for a string method.
 */
export type SearchParamValue = string | string[] | null | undefined;

/** First value of a query key — same semantics as `URLSearchParams.get`. */
export const firstSearchParam = (value: SearchParamValue): string | undefined =>
  Array.isArray(value) ? value[0] : (value ?? undefined);

/**
 * Narrows an untrusted `?next=` value to a same-origin path. Accepts the raw
 * shapes both a server `searchParams` read and a client query lookup produce.
 */
export const safeNextPath = (value: SearchParamValue): string => {
  const next = firstSearchParam(value);
  if (!next || !next.startsWith("/")) {
    return DEFAULT_NEXT_PATH;
  }
  try {
    const url = new URL(next, SAME_ORIGIN);
    if (url.origin !== SAME_ORIGIN) {
      return DEFAULT_NEXT_PATH;
    }
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return DEFAULT_NEXT_PATH;
  }
};
