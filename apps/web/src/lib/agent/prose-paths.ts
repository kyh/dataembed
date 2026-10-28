/**
 * Which paths have a Markdown version, apart from the prose itself (`site-pages.ts`): the proxy
 * imports this on every negotiated request, and must not bundle the pages' text to do it.
 */

/** The prose pages' paths; each `ProsePage.path` is one of them. */
export const PROSE_PAGE_PATHS = ["/about", "/contact", "/privacy", "/terms"] as const;

export type ProsePagePath = (typeof PROSE_PAGE_PATHS)[number];

const prosePagePaths: ReadonlySet<string> = new Set(PROSE_PAGE_PATHS);

/**
 * Whether a path has a Markdown version (`/api/markdown` serves it): the home page, the prose
 * pages and the docs. The app and sign-in pages are HTML only, so `Accept: text/markdown` there
 * gets the page itself rather than a Markdown 404.
 */
export const hasMarkdownVersion = (pathname: string): boolean =>
  pathname === "/" ||
  pathname === "/docs" ||
  pathname.startsWith("/docs/") ||
  prosePagePaths.has(pathname);
