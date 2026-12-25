import type { Metadata } from "next";

import { siteConfig } from "#/lib/site-config.ts";

/** Every social card is 1200×630, the size og:image consumers crop to. */
export const OG_IMAGE_SIZE = { height: 630, width: 1200 };

interface PageCard {
  url: string;
  alt: string;
}

export const siteCard: PageCard = {
  alt: `${siteConfig.name} — Malleable software on your own data`,
  url: "/opengraph-image",
};

/** Under `/og/`, which the proxy skips. */
export const sitePageCard = (page: { url: string; data: { title: string } }) =>
  ({
    alt: `${page.data.title} — ${siteConfig.name}`,
    url: `/og/pages${page.url}/image.png`,
  }) satisfies PageCard;

/** The trailing `image.png` keeps the docs index (no slugs) a valid catch-all. */
export const docPageCard = (page: { slugs: string[]; data: { title: string } }) =>
  ({
    alt: `${page.data.title} — ${siteConfig.name} docs`,
    url: `/og/docs/${[...page.slugs, "image.png"].join("/")}`,
  }) satisfies PageCard;

interface PageMetadataInput {
  /** Route path, e.g. `/docs/api`; also the canonical and og:url. */
  path: string;
  title: string;
  description: string;
  type?: "article" | "website";
  card?: PageCard;
  modifiedTime?: string;
}

/**
 * A page's `openGraph` and `twitter` replace the root layout's whole objects, so each restates the
 * site-wide fields, and `openGraph` names the card even when it is the site's own.
 */
export const pageMetadata = ({
  path,
  title,
  description,
  type = "website",
  card = siteCard,
  modifiedTime,
}: PageMetadataInput) => {
  const base = {
    description,
    images: [{ ...card, ...OG_IMAGE_SIZE }],
    locale: "en_US",
    siteName: siteConfig.name,
    title,
    url: path,
  };

  return {
    alternates: { canonical: path },
    description,
    openGraph:
      type === "article"
        ? { ...base, modifiedTime, type: "article" }
        : { ...base, type: "website" },
    title,
    twitter: { card: "summary_large_image", creator: siteConfig.twitter },
  } satisfies Metadata;
};

/**
 * A per-viewer page's title from its own read, which the request's query client shares with the
 * page. The read is access-checked as the page's is, and any failure keeps `fallback`: a tab never
 * names what its viewer may not read, and a title never fails the page.
 */
export const titleFromRead = async <T>(
  read: () => Promise<T>,
  title: (data: T) => string,
  fallback: string,
) => {
  try {
    return { title: title(await read()) };
  } catch {
    return { title: fallback };
  }
};

/** For auth, dashboard and per-viewer pages: never in a search index. */
export const noIndex: Metadata["robots"] = { follow: false, index: false };
