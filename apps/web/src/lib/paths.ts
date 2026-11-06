/** Paths within the app: matching a page against a section. */

/** True on `href` itself or any page below it (`/acme-k3x9q0/objects/deals/42` for its deals). */
export const isAtOrBelow = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);
