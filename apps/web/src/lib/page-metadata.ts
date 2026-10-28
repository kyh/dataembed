import type { Metadata } from "next";

import type { ProsePage } from "@/lib/agent/site-pages";
import { siteConfig } from "@/lib/site-config";

/** Every social card is 1200×630, the size og:image consumers crop to. */
export const OG_IMAGE_SIZE = { height: 630, width: 1200 };

/** A page's own 1200×630 card: where it is served and what it shows. */
export interface PageCard {
  url: string;
  alt: string;
}

/** The site-wide card `app/opengraph-image.tsx` renders. */
export const siteCard: PageCard = {
  alt: `${siteConfig.name} — The CRM you can rebuild`,
  url: "/opengraph-image",
};

/**
 * A prose page's card (`/about` → `/og/pages/about/image.png`), served by
 * `app/og/pages/[...slug]/route.tsx`. Under `/og/`, which the proxy skips.
 */
export const prosePageCard = (page: Pick<ProsePage, "path" | "title">): PageCard => ({
  alt: `${page.title} — ${siteConfig.name}`,
  url: `/og/pages${page.path}/image.png`,
});

/**
 * A docs page's card (`/docs/api` → `/og/docs/api/image.png`), served by
 * `app/og/docs/[...slug]/route.tsx`. The trailing `image.png` keeps the docs index (no slugs) a
 * valid catch-all.
 */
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
  /** The page's own social card; the site-wide one (the home page's) when left out. */
  card?: PageCard;
  modifiedTime?: string;
}

/**
 * A page's title, description, canonical, Open Graph and Twitter card. A page's `openGraph` and
 * `twitter` replace the root layout's whole objects, so each restates the site-wide fields (site
 * name, locale, creator), and `openGraph` names the card image even when it is the site's own.
 * Next fills the Twitter card's title, description and image from the Open Graph ones.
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
