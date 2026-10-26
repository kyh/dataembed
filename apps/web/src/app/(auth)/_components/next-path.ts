// Only same-origin paths are safe post-auth targets. Resolving against a
// dummy origin catches protocol-relative ("//evil.com") and backslash
// ("/\\evil.com", which WHATWG normalizes to "//evil.com") payloads that a
// naive startsWith("/") check lets through.
const SAME_ORIGIN = "http://localhost";

export const DEFAULT_NEXT_PATH = "/home";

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
 * A root-relative path: one leading "/" and no second slash or backslash
 * after it, which a browser would read as "//host" (another origin).
 */
const isRootRelative = (path: string): boolean => /^\/(?![/\\])/u.test(path);

/**
 * Narrows an untrusted `?next=` value to a same-origin path. Accepts the raw
 * shapes both a server `searchParams` read and a client query lookup produce.
 *
 * The normalized result is checked again, not just the input: dot segments can
 * collapse a same-origin input into a protocol-relative path
 * ("/.//evil.com" resolves to the pathname "//evil.com").
 */
export const safeNextPath = (value: SearchParamValue): string => {
  const next = firstSearchParam(value);
  if (!next || !isRootRelative(next)) {
    return DEFAULT_NEXT_PATH;
  }
  try {
    const url = new URL(next, SAME_ORIGIN);
    if (url.origin !== SAME_ORIGIN) {
      return DEFAULT_NEXT_PATH;
    }
    const result = `${url.pathname}${url.search}${url.hash}`;
    if (!isRootRelative(result) || new URL(result, SAME_ORIGIN).origin !== SAME_ORIGIN) {
      return DEFAULT_NEXT_PATH;
    }
    return result;
  } catch {
    return DEFAULT_NEXT_PATH;
  }
};

/**
 * The link from one auth page to the other ("Register" on login, "Login" on
 * register), carrying a safe `?next=` along so switching forms doesn't drop
 * where the person was headed (an invite link, a page that needed a session).
 */
export const authPageHref = (
  page: "/auth/login" | "/auth/register",
  next: SearchParamValue,
): string => {
  const nextPath = safeNextPath(next);
  return nextPath === DEFAULT_NEXT_PATH ? page : `${page}?next=${encodeURIComponent(nextPath)}`;
};
