import { isAtOrBelow } from "@/lib/paths";

/**
 * One per file in `content/pages`, apart from the content source: the proxy imports this and must
 * not bundle the pages.
 */
export const PROSE_PAGE_PATHS = ["/about", "/contact", "/privacy", "/terms"] as const;

export type ProsePagePath = (typeof PROSE_PAGE_PATHS)[number];

const prosePagePaths: ReadonlySet<string> = new Set(PROSE_PAGE_PATHS);

/** App pages are HTML only, so `Accept: text/markdown` there gets the page, not a Markdown 404. */
export const hasMarkdownVersion = (pathname: string): boolean =>
  pathname === "/" || isAtOrBelow(pathname, "/docs") || prosePagePaths.has(pathname);
