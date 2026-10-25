/**
 * Pages that need a signed-in user: the workspace home, every object and record page, and every
 * settings page. Each still gates itself with requireUser; the proxy only redirects early when no
 * session cookie is present at all. `proxy.ts`'s matcher names the same paths as literals, since
 * Next reads it statically.
 */
export const PROTECTED_PATHS = ["/home", "/objects", "/settings"] as const;

export type ProtectedPath = (typeof PROTECTED_PATHS)[number];

/** True for a protected path itself or any page below it (`/objects/companies/42`). */
export const isProtectedPath = (pathname: string): pathname is `/${string}` =>
  PROTECTED_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));

/** Where a signed-out visitor goes, carrying the page to return to. */
export const loginPathFor = (next: `/${string}`) => `/auth/login?next=${encodeURIComponent(next)}`;
