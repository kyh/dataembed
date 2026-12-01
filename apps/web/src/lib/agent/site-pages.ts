// WARNING: keep this apart from `lib/source.ts`: the proxy imports it and must not bundle the pages' text.
import { isAtOrBelow } from "#/lib/paths.ts";

export const SITE_PAGE_PATHS = ["/about", "/contact", "/privacy", "/terms"] as const;

export type SitePagePath = (typeof SITE_PAGE_PATHS)[number];

const sitePagePaths: ReadonlySet<string> = new Set(SITE_PAGE_PATHS);

/** App pages are HTML only, so `Accept: text/markdown` there gets the page, not a Markdown 404. */
export const hasMarkdownVersion = (pathname: string) =>
  pathname === "/" || isAtOrBelow(pathname, "/docs") || sitePagePaths.has(pathname);
