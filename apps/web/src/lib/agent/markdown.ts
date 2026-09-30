import { siteConfig } from "@/lib/site-config";

import { agentEndpoints, siteIntroParagraphs, siteSummary, whenToUse } from "./site-overview";
import type { ProseBlock, ProseListItem, ProsePage } from "./site-pages";
import { prosePages } from "./site-pages";

export const absoluteUrl = (path: string): string =>
  path.startsWith("http") || path.startsWith("mailto:") ? path : `${siteConfig.url}${path}`;

const renderListItem = (item: ProseListItem): string => {
  const label = item.href ? `[${item.label}](${absoluteUrl(item.href)})` : `**${item.label}**`;
  return item.text ? `- ${label}: ${item.text}` : `- ${label}`;
};

export const renderList = (items: ProseListItem[]): string => items.map(renderListItem).join("\n");

const renderBlock = (block: ProseBlock): string => {
  if (block.kind === "heading") {
    return `## ${block.text}`;
  }
  if (block.kind === "list") {
    return renderList(block.items);
  }
  return block.text;
};

const withTrailingNewline = (body: string): string => `${body.trimEnd()}\n`;

const footerLine = `[${siteConfig.name}](${siteConfig.url}) · [All pages](${absoluteUrl("/sitemap.xml")}) · [llms.txt](${absoluteUrl("/llms.txt")})`;

export interface DocPage {
  title: string;
  description?: string;
  url: string;
}

export const pageLinks = (docs: DocPage[]): ProseListItem[] => [
  ...docs.map((doc) => ({ href: doc.url, label: doc.title, text: doc.description })),
  ...prosePages.map((page) => ({ href: page.path, label: page.title, text: page.description })),
];

export const renderProsePageMarkdown = (page: ProsePage): string =>
  withTrailingNewline(
    [
      `# ${page.heading}`,
      "",
      `> ${page.description}`,
      "",
      ...(page.updated ? [`Last updated ${page.updated}`, ""] : []),
      ...page.blocks.flatMap((block) => [renderBlock(block), ""]),
      "---",
      "",
      footerLine,
    ].join("\n"),
  );

export const renderDocMarkdown = (doc: DocPage, body: string): string =>
  withTrailingNewline(
    [
      `# ${doc.title}`,
      "",
      ...(doc.description ? [`> ${doc.description}`, ""] : []),
      body.trim(),
      "",
      "---",
      "",
      footerLine,
    ].join("\n"),
  );

export const renderHomeMarkdown = (docs: DocPage[]): string =>
  withTrailingNewline(
    [
      `# ${siteConfig.name} — ${siteConfig.description}`,
      "",
      `> ${siteSummary}`,
      "",
      ...siteIntroParagraphs.flatMap((paragraph) => [paragraph, ""]),
      "## When to use this",
      "",
      renderList(whenToUse),
      "",
      "## Machine-readable endpoints",
      "",
      renderList(agentEndpoints),
      "",
      "## Pages",
      "",
      renderList(pageLinks(docs)),
    ].join("\n"),
  );

/**
 * Same links in both representations: the HTML `not-found` page renders this
 * list too, so a dead URL leads to the same recovery paths either way.
 */
export const notFoundRecoveryLinks: ProseListItem[] = [
  { href: "/", label: "Home", text: "build a webset from a plain-English query" },
  { href: "/docs", label: "Docs", text: "how it works, search providers, the API" },
  { href: "/llms.txt", label: "/llms.txt", text: "site overview for agents" },
  { href: "/sitemap.xml", label: "/sitemap.xml", text: "every indexable URL" },
  { href: "/openapi.json", label: "/openapi.json", text: "the JSON API spec" },
  { href: "/contact", label: "Contact", text: "how to reach a human" },
];

export const renderNotFoundMarkdown = (pathname: string): string =>
  withTrailingNewline(
    [
      "# 404 — Page not found",
      "",
      `> \`${pathname}\` does not exist on ${siteConfig.url}.`,
      "",
      "Try one of these instead:",
      "",
      renderList(notFoundRecoveryLinks),
    ].join("\n"),
  );
