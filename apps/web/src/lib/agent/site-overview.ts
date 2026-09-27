import { siteConfig } from "@/lib/site-config";

import type { ProseListItem } from "./site-pages";

/**
 * The single description of what the product is and when an agent should
 * reach for it. `/llms.txt`, the Markdown home page and the JSON-LD graph all
 * read from here, so none of them drift from the others.
 */

export const siteSummary = `${siteConfig.name} turns a plain-English description into a verified, structured dataset — a "webset" — by searching the web across several providers, checking every row against your criteria with cited evidence, and extracting the columns you ask for.`;

export const siteIntroParagraphs: string[] = [
  `${siteConfig.name} is an open-source alternative to Exa Websets, built and maintained by Kaiyu Hsu. Describe what you want ("seed-stage climate startups in Europe"), and an agent plans search queries, yes/no criteria and enrichment columns, fans the queries out across Exa, Parallel, Firecrawl and search-grounded models, then visits every candidate page to verify it.`,
  "Each row carries a verdict per criterion (match, partial, no_match, needs_review) with a verbatim quote from the source page, plus extracted values for every enrichment column. Finished websets export as CSV or JSON.",
];

/**
 * Concrete jobs this is right for — and the ones it is not, so an agent can
 * rule it out fast.
 */
export const whenToUse: ProseListItem[] = [
  {
    label: "Building a list of real-world entities from the open web",
    text: 'companies, people, research papers, articles or posts that match several conditions at once — e.g. "AI startups in San Francisco that raised a Series A"',
  },
  {
    label: "You need evidence, not just links",
    text: "every row is checked against each criterion, and each verdict cites a verbatim quote from the page, so a human can audit the list",
  },
  {
    label: "You need structured columns",
    text: "ask for enrichment columns (text, url, number or date) and the agent extracts them per row; export as CSV or JSON",
  },
  {
    label: "Doing it programmatically",
    text: `create a webset, start a run and poll it over the JSON API at ${siteConfig.url}/api/v1 — no API key needed for anonymous websets (rate limited per IP). The OpenAPI spec is at ${siteConfig.url}/openapi.json`,
  },
  {
    label: "Not a fit",
    text: "single factual questions (use a search engine), real-time data feeds, or scraping one known site. A run takes minutes, not milliseconds, and anonymous websets are capped at 10 results",
  },
];

/** Machine-readable surfaces, with what each one returns. */
export const agentEndpoints: ProseListItem[] = [
  {
    href: "/openapi.json",
    label: "/openapi.json",
    text: "OpenAPI 3 spec for the JSON API — create, run, poll and edit websets",
  },
  {
    label: "/api/v1/search/<operation>",
    text: "the JSON API itself; every operation is a POST with a JSON body, and errors are JSON",
  },
  {
    label: "/api/sessions/<id>/export?format=csv|json",
    text: "download a finished webset",
  },
  { href: "/docs/api", label: "API guide", text: "worked curl examples and access rules" },
  { href: "/sitemap.xml", label: "/sitemap.xml", text: "every indexable URL" },
  {
    label: "Markdown for any page",
    text: "send `Accept: text/markdown` to any page URL and the same content comes back as Markdown",
  },
];
