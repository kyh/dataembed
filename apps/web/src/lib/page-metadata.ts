import type { Metadata } from "next";

import type { ProsePage } from "@/lib/agent/site-pages";
import { siteConfig } from "@/lib/site-config";

/** Every social card is 1200×630, the size og:image consumers crop to. */
export const OG_IMAGE_SIZE = { height: 630, width: 1200 };

/** The site-wide card `app/opengraph-image.tsx` and `app/twitter-image.tsx` render. */
export const siteCard = {
  alt: `${siteConfig.name} — Search the web like a database`,
  twitter: "/twitter-image",
  url: "/opengraph-image",
} as const;

/** A page's own 1200×630 card: where it is served and what it shows. */
export interface PageCard {
  url: string;
  alt: string;
}

/**
 * A prose page's card (`/about` → `/og/pages/about/image.png`), served by
 * `app/og/pages/[...slug]/route.tsx`. Under `/og/`, which the proxy skips.
 */
export const prosePageCard = (page: Pick<ProsePage, "path" | "title">): PageCard => ({
  alt: `${page.title} — ${siteConfig.name}`,
  url: `/og/pages${page.path}/image.png`,
});

type OpenGraph = NonNullable<Metadata["openGraph"]>;

interface PageMetadataInput {
  /** Route path, e.g. `/docs/api`; also the canonical and og:url. */
  path: string;
  title: string;
  description: string;
  /** The `<title>` when it should differ from og:title (the template still applies). */
  documentTitle?: string;
  type?: "article" | "website";
  /** The page's own social card; the site-wide one (the home page's) when left out. */
  card?: PageCard;
  modifiedTime?: string;
}

/**
 * A page's title, description, canonical, Open Graph and Twitter card. A
 * page's `openGraph` and `twitter` replace the root layout's whole objects, so
 * each one restates the site-wide fields (site name, locale, creator).
 */
export const pageMetadata = ({
  path,
  title,
  description,
  documentTitle,
  type = "website",
  card,
  modifiedTime,
}: PageMetadataInput): Metadata => {
  const base = { description, locale: "en_US", siteName: siteConfig.name, title, url: path };
  const openGraph: OpenGraph =
    type === "article" ? { ...base, modifiedTime, type: "article" } : { ...base, type: "website" };
  // A page's `openGraph` replaces the root's, file-based image included, so a
  // page without a card of its own names the site card again here.
  const ogImage = card ?? { alt: siteCard.alt, url: siteCard.url };
  const twitterImage = card ?? { alt: siteCard.alt, url: siteCard.twitter };
  openGraph.images = [{ ...ogImage, ...OG_IMAGE_SIZE }];
  const twitter: NonNullable<Metadata["twitter"]> = {
    card: "summary_large_image",
    creator: siteConfig.twitter,
    description,
    images: [{ ...twitterImage, ...OG_IMAGE_SIZE }],
    title,
  };
  return {
    alternates: { canonical: path },
    description,
    openGraph,
    title: documentTitle ?? title,
    twitter,
  };
};

/** For auth, dashboard and per-viewer pages: never in a search index. */
export const noIndex: Metadata["robots"] = { follow: false, index: false };
