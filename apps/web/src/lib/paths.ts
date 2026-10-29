/** Paths within the app: matching a page against a section, and telling an untrusted path is ours. */

/** True on `href` itself or any page below it (`/acme-k3x9q0/objects/deals/42` for its deals). */
export const isAtOrBelow = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

// Any dummy origin works: only whether a path stays on it matters.
const SAME_ORIGIN = "http://localhost";

/**
 * A root-relative path: one leading "/" and no second slash or backslash after it, which a
 * browser would read as "//host" (another origin).
 */
const isRootRelative = (path: string): boolean => /^\/(?![/\\])/u.test(path);

/**
 * `path` normalized when it stays on this origin (`/acme-k3x9q0/objects/deals?view=1#top`), else
 * null. Resolving against an origin catches protocol-relative (`//evil.com`) and backslash
 * (`/\evil.com`, which WHATWG normalizes to `//evil.com`) paths, and the normalized result is
 * checked again: dot segments can collapse a same-origin input into a protocol-relative path
 * (`/.//evil.com` resolves to the pathname `//evil.com`).
 */
export const sameOriginPath = (path: string): string | null => {
  if (!isRootRelative(path)) {
    return null;
  }
  try {
    const url = new URL(path, SAME_ORIGIN);
    const result = `${url.pathname}${url.search}${url.hash}`;
    return url.origin === SAME_ORIGIN &&
      isRootRelative(result) &&
      new URL(result, SAME_ORIGIN).origin === SAME_ORIGIN
      ? result
      : null;
  } catch {
    return null;
  }
};
