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
        url: absoluteUrl("/contact", siteConfig.url),
      },
      {
        "@type": "ContactPoint",
        availableLanguage: ["en"],
        contactType: "technical support",
        email: siteConfig.email,
        url: absoluteUrl("/contact", siteConfig.url),
      },
    ],
    description: siteSummary,
    email: siteConfig.email,
    founder: { "@type": "Person", name: "Kaiyu Hsu", url: "https://kyh.io" },
    logo: {
      "@type": "ImageObject",
      height: 96,
      url: absoluteUrl("/favicon/favicon-96x96.png", siteConfig.url),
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
    applicationSubCategory: "Customer relationship management",
    description: siteSummary,
    featureList: [
      "Records in a managed Postgres or your own, read and written in place",
      "Custom objects, fields and saved views over any table",
      "AI attributes that fill a value per record with cited evidence",
      "Built-in copilot that asks before every write",
      "MCP server and JSON API (OpenAPI at /openapi.json) for your own agents, with scoped API keys",
      "Plugins: web search, AI attributes, copilot instructions",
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

export const buildHomeGraph = () =>
  ({
    "@context": "https://schema.org",
    "@graph": [buildOrganization(), buildWebSite(), buildSoftwareApplication()],
  }) satisfies JsonLdNode;

export const buildProsePageGraph = (page: ProsePage) =>
  ({
    "@context": "https://schema.org",
    "@graph": [
      buildOrganization(),
      {
        "@id": `${absoluteUrl(page.path, siteConfig.url)}#webpage`,
        "@type": page.schemaType,
        about: { "@id": ORGANIZATION_ID },
        description: page.description,
        inLanguage: "en-US",
        isPartOf: { "@id": WEBSITE_ID },
        name: page.title,
        url: absoluteUrl(page.path, siteConfig.url),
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
  /** The `lastModified` date hand-set in the page's frontmatter. */
  lastModified: Date;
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
    "@id": `${absoluteUrl(page.url, siteConfig.url)}#breadcrumb`,
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      item: absoluteUrl(crumb.path, siteConfig.url),
      name: crumb.name,
      position: index + 1,
    })),
  } satisfies JsonLdNode;
};

export const buildTechArticle = (page: DocPageInput) =>
  ({
    "@id": `${absoluteUrl(page.url, siteConfig.url)}#article`,
    "@type": "TechArticle",
    author: { "@id": ORGANIZATION_ID },
    breadcrumb: { "@id": `${absoluteUrl(page.url, siteConfig.url)}#breadcrumb` },
    dateModified: page.lastModified.toISOString(),
    description: page.description,
    headline: page.title,
    image: absoluteUrl(page.image, siteConfig.url),
    inLanguage: "en-US",
    isPartOf: { "@id": WEBSITE_ID },
    mainEntityOfPage: absoluteUrl(page.url, siteConfig.url),
    name: page.title,
    publisher: { "@id": ORGANIZATION_ID },
    url: absoluteUrl(page.url, siteConfig.url),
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
