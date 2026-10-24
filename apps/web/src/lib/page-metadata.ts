import type { Metadata } from "next";

import { siteConfig } from "@/lib/site-config";

/**
 * The og:video: the webset grid filling in row by row, recorded by
 * `pnpm -F @repo/web og:video` (`scripts/og-video.ts`) from `src/app/og-scene`.
 */
export const ogVideo = {
  description:
    "A webset building in Dataembed: candidate rows stream into the table, then each one is verified against the criteria and its columns are extracted.",
  duration: "PT8S",
  height: 630,
  name: `${siteConfig.name}: a webset filling in row by row`,
  poster: "/og/og-poster.jpg",
  type: "video/mp4",
  /** The day the clip was last recorded. */
  uploadDate: "2026-10-24",
  url: "/og/og.mp4",
  width: 1200,
} as const;

/** Every social card is 1200×630, the size og:image consumers crop to. */
export const OG_IMAGE_SIZE = { height: 630, width: 1200 };

/** The site-wide card `app/opengraph-image.tsx` and `app/twitter-image.tsx` render. */
export const siteCard = {
  alt: `${siteConfig.name} — Search the web like a database`,
  twitter: "/twitter-image",
  url: "/opengraph-image",
} as const;

type OpenGraph = NonNullable<Metadata["openGraph"]>;
type OgImages = NonNullable<OpenGraph["images"]>;
type OgVideos = NonNullable<OpenGraph["videos"]>;

interface PageMetadataInput {
  /** Route path, e.g. `/docs/api`; also the canonical and og:url. */
  path: string;
  title: string;
  description: string;
  /** The `<title>` when it should differ from og:title (the template still applies). */
  documentTitle?: string;
  type?: "article" | "website";
  /** The page's own social card; the site-wide one when left out. */
  images?: OgImages;
  videos?: OgVideos;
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
  images,
  videos,
  modifiedTime,
}: PageMetadataInput): Metadata => {
  const base = { description, locale: "en_US", siteName: siteConfig.name, title, url: path };
  const openGraph: OpenGraph =
    type === "article" ? { ...base, modifiedTime, type: "article" } : { ...base, type: "website" };
  // A page's `openGraph` replaces the root's, file-based image included, so the
  // site card is named again here.
  openGraph.images = images ?? [{ alt: siteCard.alt, url: siteCard.url, ...OG_IMAGE_SIZE }];
  const twitter: NonNullable<Metadata["twitter"]> = {
    card: "summary_large_image",
    creator: siteConfig.twitter,
    description,
    images: images ?? [{ alt: siteCard.alt, url: siteCard.twitter, ...OG_IMAGE_SIZE }],
    title,
  };
  if (videos) {
    openGraph.videos = videos;
  }
  return {
    alternates: { canonical: path },
    description,
    openGraph,
    title: documentTitle ?? title,
    twitter,
  };
};

/** The og:video tags, with absolute URLs (`secure_url` included). */
export const ogVideoTags: OgVideos = [
  {
    height: ogVideo.height,
    secureUrl: `${siteConfig.url}${ogVideo.url}`,
    type: ogVideo.type,
    url: `${siteConfig.url}${ogVideo.url}`,
    width: ogVideo.width,
  },
];

/** For auth, dashboard and per-viewer pages: never in a search index. */
export const noIndex: Metadata["robots"] = { follow: false, index: false };
