import type { InferPageType } from "fumadocs-core/source";
import { loader } from "fumadocs-core/source";

import type { SitePages } from "@/lib/agent/markdown";
import type { ProsePagePath } from "@/lib/agent/prose-paths";

import { docs, pages } from "../../.source/server";

export const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
});

/** About, Contact, Privacy and Terms, from `content/pages`. */
export const prosePages = loader({ baseUrl: "/", source: pages.toFumadocsSource() });

type ProsePage = InferPageType<typeof prosePages>;

const linksOf = (pageList: { url: string; data: { title: string; description?: string } }[]) =>
  pageList.map((page) => ({
    description: page.data.description,
    title: page.data.title,
    url: page.url,
  }));

/** What the Markdown home page and `/llms.txt` list. */
export const getSitePages = (): SitePages => ({
  docs: linksOf(source.getPages()),
  pages: linksOf(prosePages.getPages()),
});

export const findProsePage = (pathname: string): ProsePage | undefined =>
  prosePages.getPage(pathname.split("/").filter(Boolean));

/** For a page's own route, which exists because its file does. */
export const getProsePage = (path: ProsePagePath): ProsePage => {
  const page = findProsePage(path);
  if (!page) {
    throw new Error(`No content/pages file for ${path}`);
  }
  return page;
};
