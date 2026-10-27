import { loader } from "fumadocs-core/source";

import { docs } from "../../.source/server";

// See https://fumadocs.vercel.app/docs/headless/source-api for more info
export const source = loader({
  // it assigns a URL to your pages
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
});

export const getDocPages = () =>
  source.getPages().map((page) => ({
    description: page.data.description,
    title: page.data.title,
    url: page.url,
  }));

/**
 * A docs page's social card, served by `app/og/docs/[...slug]/route.tsx`. The
 * trailing `image.png` keeps the docs index (no slugs) a valid catch-all.
 */
export const getPageImage = (page: { slugs: string[] }) => {
  const segments = [...page.slugs, "image.png"];
  return { segments, url: `/og/docs/${segments.join("/")}` };
};
