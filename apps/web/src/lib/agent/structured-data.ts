import { ogVideo } from "@/lib/page-metadata";
import { siteConfig } from "@/lib/site-config";

import { absoluteUrl } from "./markdown";
import { siteSummary } from "./site-overview";
import type { ProsePage } from "./site-pages";

/**
 * A JSON-LD document: plain JSON. `undefined` is allowed because
 * `JSON.stringify` drops it, which is how an optional field is left out.
 */
export type JsonLdValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | JsonLdValue[]
  | { [key: string]: JsonLdValue };

export interface JsonLdNode {
  [key: string]: JsonLdValue;
}

const ORGANIZATION_ID = `${siteConfig.url}/#organization`;
const WEBSITE_ID = `${siteConfig.url}/#website`;
const APPLICATION_ID = `${siteConfig.url}/#application`;

const sameAs = [siteConfig.authorGithub, siteConfig.x];

/**
 * No `address` or `telephone`: this is a one-person project with
 * no premises or phone line, and inventing either to satisfy a validator would
 * be worse than leaving them out.
 */
export const buildOrganization = () =>
  ({
    "@id": ORGANIZATION_ID,
    "@type": "Organization",
    contactPoint: [
      {
        "@type": "ContactPoint",
        availableLanguage: ["en"],
        contactType: "customer support",
        email: siteConfig.email,
        url: absoluteUrl("/contact"),
      },
      {
        "@type": "ContactPoint",
        availableLanguage: ["en"],
        contactType: "technical support",
        email: siteConfig.email,
        url: absoluteUrl("/contact"),
      },
    ],
    description: siteSummary,
    email: siteConfig.email,
    founder: { "@type": "Person", name: "Kaiyu Hsu", url: "https://kyh.io" },
    logo: {
      "@type": "ImageObject",
      height: 96,
      url: absoluteUrl("/favicon/favicon-96x96.png"),
      width: 96,
    },
    name: siteConfig.name,
    sameAs,
    url: siteConfig.url,
  }) satisfies JsonLdNode;

export const buildWebSite = () =>
  ({
    "@id": WEBSITE_ID,
    "@type": "WebSite",
    description: siteConfig.description,
    inLanguage: "en-US",
    name: siteConfig.name,
    publisher: { "@id": ORGANIZATION_ID },
    url: siteConfig.url,
  }) satisfies JsonLdNode;

export const buildSoftwareApplication = () =>
  ({
    "@id": APPLICATION_ID,
    "@type": "SoftwareApplication",
    applicationCategory: "BusinessApplication",
    applicationSubCategory: "Web research",
    description: siteSummary,
    featureList: [
      "Plain-English queries become search queries, criteria and enrichment columns",
      "Multi-provider web search: Exa, Parallel, Firecrawl, search-grounded models",
      "Per-criterion verdicts with verbatim cited evidence",
      "CSV and JSON export",
      "JSON API with an OpenAPI spec at /openapi.json",
    ],
    isAccessibleForFree: true,
    name: siteConfig.name,
    offers: {
      "@type": "Offer",
      availability: "https://schema.org/InStock",
      price: "0",
      priceCurrency: "USD",
    },
    operatingSystem: "Any",
    publisher: { "@id": ORGANIZATION_ID },
    sameAs,
    url: siteConfig.url,
  }) satisfies JsonLdNode;

/** The og:video: the clip the home page's `og:video` tags point at. */
export const buildVideoObject = () =>
  ({
    "@id": `${siteConfig.url}/#video`,
    "@type": "VideoObject",
    contentUrl: absoluteUrl(ogVideo.url),
    description: ogVideo.description,
    duration: ogVideo.duration,
    height: ogVideo.height,
    name: ogVideo.name,
    publisher: { "@id": ORGANIZATION_ID },
    thumbnailUrl: absoluteUrl(ogVideo.poster),
    uploadDate: ogVideo.uploadDate,
    width: ogVideo.width,
  }) satisfies JsonLdNode;

export const buildHomeGraph = () =>
  ({
    "@context": "https://schema.org",
    "@graph": [buildOrganization(), buildWebSite(), buildSoftwareApplication(), buildVideoObject()],
  }) satisfies JsonLdNode;

export const buildProsePageGraph = (page: ProsePage) =>
  ({
    "@context": "https://schema.org",
    "@graph": [
      buildOrganization(),
      {
        "@id": `${absoluteUrl(page.path)}#webpage`,
        "@type": page.schemaType,
        about: { "@id": ORGANIZATION_ID },
        description: page.description,
        inLanguage: "en-US",
        isPartOf: { "@id": WEBSITE_ID },
        name: page.title,
        url: absoluteUrl(page.path),
      },
    ],
  }) satisfies JsonLdNode;

export interface DocPageInput {
  title: string;
  description?: string;
  /** Route path, e.g. `/docs/api`. */
  url: string;
  /** Path of the page's own social card. */
  image: string;
  lastModified?: Date;
}

const DOCS_ROOT = "/docs";

/** Home › Docs › page; the docs index is the Docs crumb itself. */
export const buildDocBreadcrumbs = (page: DocPageInput) => {
  const crumbs = [
    { name: siteConfig.name, path: "/" },
    { name: "Docs", path: DOCS_ROOT },
  ];
  if (page.url !== DOCS_ROOT) {
    crumbs.push({ name: page.title, path: page.url });
  }
  return {
    "@id": `${absoluteUrl(page.url)}#breadcrumb`,
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      item: absoluteUrl(crumb.path),
      name: crumb.name,
      position: index + 1,
    })),
  } satisfies JsonLdNode;
};

export const buildTechArticle = (page: DocPageInput) =>
  ({
    "@id": `${absoluteUrl(page.url)}#article`,
    "@type": "TechArticle",
    author: { "@id": ORGANIZATION_ID },
    breadcrumb: { "@id": `${absoluteUrl(page.url)}#breadcrumb` },
    dateModified: page.lastModified?.toISOString(),
    description: page.description,
    headline: page.title,
    image: absoluteUrl(page.image),
    inLanguage: "en-US",
    isPartOf: { "@id": WEBSITE_ID },
    mainEntityOfPage: absoluteUrl(page.url),
    name: page.title,
    publisher: { "@id": ORGANIZATION_ID },
    url: absoluteUrl(page.url),
  }) satisfies JsonLdNode;

/** A docs page: a TechArticle with its breadcrumb trail. */
export const buildDocPageGraph = (page: DocPageInput) =>
  ({
    "@context": "https://schema.org",
    "@graph": [buildOrganization(), buildTechArticle(page), buildDocBreadcrumbs(page)],
  }) satisfies JsonLdNode;
/**
 * The output lands in a `<script>` body, so any `<` that could start a
 * `</script>` is escaped; `<` parses back to `<`.
 */
export const serializeJsonLd = (node: JsonLdNode): string =>
  JSON.stringify(node).replaceAll("<", "\\u003c");
