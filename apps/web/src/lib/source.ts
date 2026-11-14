import type { InferPageType } from "fumadocs-core/source";
import { loader } from "fumadocs-core/source";
import { toFumadocsSource } from "fumadocs-mdx/runtime/server";

import type { ProsePagePath } from "@/lib/agent/prose-paths";

import { docs, pages } from "../../.source/server";

export const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
});

export const getDocPages = () =>
  source.getPages().map((page) => ({
    description: page.data.description,
    title: page.data.title,
    url: page.url,
  }));

/** The prose pages in `content/pages`, each at the root under its file's name. */
export const proseSource = loader({
  baseUrl: "/",
  source: toFumadocsSource(pages, []),
});

export type ProsePage = InferPageType<typeof proseSource>;

/** A missing file fails the build of the route that reads it. */
export const getProsePage = (path: ProsePagePath): ProsePage => {
  const page = proseSource.getPage([path.slice(1)]);
  if (!page) {
    throw new Error(`content/pages has no page for ${path}`);
  }
  return page;
};

export const getProsePages = () =>
  proseSource.getPages().map((page) => ({
    description: page.data.description,
    title: page.data.title,
    url: page.url,
  }));
