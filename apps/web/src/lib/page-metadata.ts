import type { Metadata } from "next";

import type { ProsePage } from "@/lib/agent/site-pages";
import { siteConfig } from "@/lib/site-config";

/** Every social card is 1200×630, the size og:image consumers crop to. */
export const OG_IMAGE_SIZE = { height: 630, width: 1200 };

interface PageCard {
  url: string;
  alt: string;
}

export const siteCard: PageCard = {
  alt: `${siteConfig.name} — The CRM you can rebuild`,
  url: "/opengraph-image",
};

/** Under `/og/`, which the proxy skips. */
export const prosePageCard = (page: Pick<ProsePage, "path" | "title">): PageCard => ({
  alt: `${page.title} — ${siteConfig.name}`,
  url: `/og/pages${page.path}/image.png`,
});

/** The trailing `image.png` keeps the docs index (no slugs) a valid catch-all. */
export const docPageCard = (page: { slugs: string[]; data: { title: string } }): PageCard => ({
  alt: `${page.data.title} — ${siteConfig.name} docs`,
  url: `/og/docs/${[...page.slugs, "image.png"].join("/")}`,
});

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
}: PageMetadataInput): Metadata => {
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
  };
};

/** For auth, dashboard and per-viewer pages: never in a search index. */
export const noIndex: Metadata["robots"] = { follow: false, index: false };
