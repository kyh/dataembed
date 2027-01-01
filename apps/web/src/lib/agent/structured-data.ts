import type {
  BreadcrumbList,
  Graph,
  Organization,
  QuantitativeValue,
  SoftwareApplication,
  TechArticle,
  WebPage,
  WebSite,
} from "schema-dts";

import { MAC_DOWNLOAD_PATH } from "#/lib/mac-download.ts";
import { siteConfig } from "#/lib/site-config.ts";

import { absoluteUrl } from "./markdown.ts";
import { siteSummary } from "./site-overview.ts";

const ORGANIZATION_ID = `${siteConfig.url}/#organization`;
const WEBSITE_ID = `${siteConfig.url}/#website`;
const APPLICATION_ID = `${siteConfig.url}/#application`;
const CONTACT_URL = absoluteUrl("/contact", siteConfig.url);

const sameAs = [siteConfig.authorGithub, siteConfig.x];

const LOGO_SIZE = {
  "@type": "QuantitativeValue",
  unitCode: "E37",
  value: 96,
} satisfies QuantitativeValue;

/**
 * No `address` or `telephone`: a one-person project has neither, and inventing them to satisfy a
 * validator would be worse than leaving them out.
 */
export const ORGANIZATION = {
  "@id": ORGANIZATION_ID,
  "@type": "Organization",
  contactPoint: ["customer support", "technical support"].map((contactType) => ({
    "@type": "ContactPoint",
    availableLanguage: ["en"],
    contactType,
    email: siteConfig.email,
    url: CONTACT_URL,
  })),
  description: siteSummary,
  email: siteConfig.email,
  founder: { "@type": "Person", name: "Kaiyu Hsu", url: "https://kyh.io" },
  logo: {
    "@type": "ImageObject",
    height: LOGO_SIZE,
    url: absoluteUrl("/favicon/favicon-96x96.png", siteConfig.url),
    width: LOGO_SIZE,
  },
  name: siteConfig.name,
  sameAs,
  url: siteConfig.url,
} satisfies Organization;

const WEBSITE = {
  "@id": WEBSITE_ID,
  "@type": "WebSite",
  description: siteConfig.description,
  inLanguage: "en-US",
  name: siteConfig.name,
  publisher: { "@id": ORGANIZATION_ID },
  url: siteConfig.url,
} satisfies WebSite;

const SOFTWARE_APPLICATION = {
  "@id": APPLICATION_ID,
  "@type": "SoftwareApplication",
  applicationCategory: "BusinessApplication",
  applicationSubCategory: "Business intelligence",
  description: siteSummary,
  downloadUrl: absoluteUrl(MAC_DOWNLOAD_PATH, siteConfig.url),
  featureList: [
    "Pages, boards, buttons and automations on your own Postgres, made and changed by asking",
    "Live dashboards on your own Postgres, built by asking: filters, the change from the period before, charts, funnels, maps and tables",
    "The SQL, values and rows behind any number on a dashboard",
    "Every table browsable and editable in place, never copied; no schema changes",
    "SQL console, CSV import, CSV and JSON export",
    "One AI agent for the copilot, dashboard building, AI fill and web-search imports, on the model each workspace picks",
    "Undo for reversible writes; a person's approval for irreversible ones an agent asks for",
    "MCP server for your own agents, connected by signing in (OAuth) or with a scoped API key, and a JSON API (OpenAPI at /openapi.json)",
    "Views, layouts and plugins with an Everyone layer and a Just-me layer",
  ],
  isAccessibleForFree: true,
  name: siteConfig.name,
  offers: {
    "@type": "Offer",
    availability: "https://schema.org/LimitedAvailability",
    price: "0",
    priceCurrency: "USD",
  },
  operatingSystem: "Any",
  publisher: { "@id": ORGANIZATION_ID },
  sameAs,
  url: siteConfig.url,
} satisfies SoftwareApplication;

export const HOME_GRAPH = {
  "@context": "https://schema.org",
  "@graph": [ORGANIZATION, WEBSITE, SOFTWARE_APPLICATION],
} satisfies Graph;

interface SitePageInput {
  title: string;
  description: string;
  path: string;
  schemaType: WebPage["@type"];
}

export const buildSitePageGraph = (page: SitePageInput) => {
  const url = absoluteUrl(page.path, siteConfig.url);

  return {
    "@context": "https://schema.org",
    "@graph": [
      ORGANIZATION,
      {
        "@id": `${url}#webpage`,
        "@type": page.schemaType,
        about: { "@id": ORGANIZATION_ID },
        description: page.description,
        inLanguage: "en-US",
        isPartOf: { "@id": WEBSITE_ID },
        name: page.title,
        url,
      } satisfies WebPage,
    ],
  } satisfies Graph;
};

interface DocGraphInput {
  title: string;
  description?: string;
  path: string;
  image: string;
  /** Hand-set in the page's frontmatter. */
  lastModified: Date;
}

const DOCS_ROOT = "/docs";

/** Home › Docs › page; the docs index is the Docs crumb itself. */
export const buildDocBreadcrumbs = (page: DocGraphInput) => {
  const crumbs = [
    { name: siteConfig.name, path: "/" },
    { name: "Docs", path: DOCS_ROOT },
  ];

  if (page.path !== DOCS_ROOT) {
    crumbs.push({ name: page.title, path: page.path });
  }

  return {
    "@id": `${absoluteUrl(page.path, siteConfig.url)}#breadcrumb`,
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, index) => ({
      "@type": "ListItem",
      item: absoluteUrl(crumb.path, siteConfig.url),
      name: crumb.name,
      position: index + 1,
    })),
  } satisfies BreadcrumbList;
};

export const buildTechArticle = (page: DocGraphInput) => {
  const url = absoluteUrl(page.path, siteConfig.url);

  return {
    "@id": `${url}#article`,
    "@type": "TechArticle",
    author: { "@id": ORGANIZATION_ID },
    dateModified: page.lastModified.toISOString(),
    description: page.description,
    headline: page.title,
    image: absoluteUrl(page.image, siteConfig.url),
    inLanguage: "en-US",
    isPartOf: { "@id": WEBSITE_ID },
    mainEntityOfPage: {
      "@id": url,
      "@type": "WebPage",
      breadcrumb: { "@id": `${url}#breadcrumb` },
    },
    name: page.title,
    publisher: { "@id": ORGANIZATION_ID },
    url,
  } satisfies TechArticle;
};

export const buildDocGraph = (page: DocGraphInput) =>
  ({
    "@context": "https://schema.org",
    "@graph": [ORGANIZATION, buildTechArticle(page), buildDocBreadcrumbs(page)],
  }) satisfies Graph;

/**
 * The output lands in a `<script>` body, so any `<` that could start a
 * `</script>` is escaped; `\u003c` parses back to `<`.
 */
export const serializeJsonLd = (graph: Graph) => JSON.stringify(graph).replaceAll("<", "\\u003c");
