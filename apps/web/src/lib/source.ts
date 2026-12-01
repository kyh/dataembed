import { loader } from "fumadocs-core/source";

import type { SitePagePath } from "#/lib/agent/site-pages.ts";

import { docs, pages } from "../../.source/server.ts";

export const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
});

/** About, Contact, Privacy and Terms, from `content/pages`. */
export const sitePages = loader({ baseUrl: "/", source: pages.toFumadocsSource() });

const linksOf = (pageList: { url: string; data: { title: string; description?: string } }[]) =>
  pageList.map((page) => ({
    description: page.data.description,
    title: page.data.title,
    url: page.url,
  }));

/** What the Markdown home page and `/llms.txt` list. */
export const getPageIndex = () => ({
  docs: linksOf(source.getPages()),
  pages: linksOf(sitePages.getPages()),
});

export const findSitePage = (pathname: string) =>
  sitePages.getPage(pathname.split("/").filter(Boolean));

/** For a page's own route, which exists because its file does. */
export const getSitePage = (path: SitePagePath) => {
  const page = findSitePage(path);

  if (!page) {
    throw new Error(`No content/pages file for ${path}`);
  }

  return page;
};
