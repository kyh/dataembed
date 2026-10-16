/**
 * Pages that need a signed-in user. Each still gates itself with requireUser;
 * the proxy only redirects early when no session cookie is present at all.
 * `proxy.ts`'s matcher names the same paths as literals, since Next reads it
 * statically.
 */
export const PROTECTED_PATHS = ["/websets", "/new"] as const;

export type ProtectedPath = (typeof PROTECTED_PATHS)[number];

export const isProtectedPath = (pathname: string): pathname is ProtectedPath =>
  PROTECTED_PATHS.some((path) => path === pathname);

/** Where a signed-out visitor goes, carrying the page to return to. */
export const loginPathFor = (next: `/${string}`) => `/auth/login?next=${encodeURIComponent(next)}`;
