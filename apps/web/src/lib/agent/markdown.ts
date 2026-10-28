import { siteConfig } from "@/lib/site-config";

import { agentEndpoints, siteIntroParagraphs, siteSummary, whenToUse } from "./site-overview";
import type { ProseBlock, ProseListItem, ProsePage } from "./site-pages";
import { parseInline, prosePages } from "./site-pages";

/**
 * Agent-facing documents (`/llms.txt`, Markdown pages) link to the deployment that serves them,
 * so every builder takes that `origin` (`https://crm.example.com`, no trailing slash): a
 * self-hosted or preview deployment must not send agents, and their API keys, elsewhere.
 * In-page anchors (`#…`) stay relative: they point into the document they sit in.
 */
export const absoluteUrl = (path: string, origin: string): string =>
  path.startsWith("http") || path.startsWith("mailto:") || path.startsWith("#")
    ? path
    : `${origin}${path}`;

/** Prose text back to Markdown, with on-site links made absolute so the text stands alone. */
export const renderInline = (text: string, origin: string): string =>
  parseInline(text)
    .map((span) => {
      if (span.kind === "strong") {
        return `**${span.text}**`;
      }
      if (span.kind === "link") {
        return `[${span.text}](${absoluteUrl(span.href, origin)})`;
      }
      return span.text;
    })
    .join("");

const renderListItem = (item: ProseListItem, origin: string): string => {
  if (item.label === undefined) {
    return `- ${renderInline(item.text, origin)}`;
  }
  const label = item.href
    ? `[${item.label}](${absoluteUrl(item.href, origin)})`
    : `**${item.label}**`;
  return item.text ? `- ${label}: ${renderInline(item.text, origin)}` : `- ${label}`;
};

export const renderList = (items: ProseListItem[], origin: string): string =>
  items.map((item) => renderListItem(item, origin)).join("\n");

const tableRow = (cells: string[], origin: string): string =>
  `| ${cells.map((cell) => renderInline(cell, origin).replaceAll("|", "\\|")).join(" | ")} |`;

/** A GFM pipe table: header row, delimiter row, then one row per entry. */
const renderTable = (columns: string[], rows: string[][], origin: string): string =>
  [
    tableRow(columns, origin),
    tableRow(
      columns.map(() => "---"),
      origin,
    ),
    ...rows.map((row) => tableRow(row, origin)),
  ].join("\n");

const renderBlock = (block: ProseBlock, origin: string): string => {
  if (block.kind === "heading") {
    return `${block.level === 3 ? "###" : "##"} ${block.text}`;
  }
  if (block.kind === "list") {
    return renderList(block.items, origin);
  }
  if (block.kind === "table") {
    return renderTable(block.columns, block.rows, origin);
  }
  if (block.kind === "divider") {
    return "---";
  }
  return renderInline(block.text, origin);
};

export const withTrailingNewline = (body: string): string => `${body.trimEnd()}\n`;

const footerLine = (origin: string): string =>
  `[${siteConfig.name}](${origin}) · [All pages](${absoluteUrl("/sitemap.xml", origin)}) · [llms.txt](${absoluteUrl("/llms.txt", origin)})`;

export interface DocPage {
  title: string;
  description?: string;
  url: string;
}

export const docLinks = (docs: DocPage[]): ProseListItem[] =>
  docs.map((doc) => ({ href: doc.url, label: doc.title, text: doc.description }));

export const prosePageLinks: ProseListItem[] = prosePages.map((page) => ({
  href: page.path,
  label: page.title,
  text: page.description,
}));

export const renderProsePageMarkdown = (page: ProsePage, origin: string): string =>
  withTrailingNewline(
    [
      `# ${page.heading}`,
      "",
      `> ${page.description}`,
      "",
      ...(page.dateline ? [renderInline(page.dateline, origin), ""] : []),
      ...page.blocks.flatMap((block) => [renderBlock(block, origin), ""]),
      "---",
      "",
      footerLine(origin),
    ].join("\n"),
  );

export const renderDocMarkdown = (doc: DocPage, body: string, origin: string): string =>
  withTrailingNewline(
    [
      `# ${doc.title}`,
      "",
      ...(doc.description ? [`> ${doc.description}`, ""] : []),
      body.trim(),
      "",
      "---",
      "",
      footerLine(origin),
    ].join("\n"),
  );

export const renderHomeMarkdown = (docs: DocPage[], origin: string): string =>
  withTrailingNewline(
    [
      `# ${siteConfig.name} — ${siteConfig.description}`,
      "",
      `> ${siteSummary}`,
      "",
      ...siteIntroParagraphs.flatMap((paragraph) => [paragraph, ""]),
      "## When to use this",
      "",
      renderList(whenToUse(origin), origin),
      "",
      "## Machine-readable endpoints",
      "",
      renderList(agentEndpoints, origin),
      "",
      "## Pages",
      "",
      renderList([...docLinks(docs), ...prosePageLinks], origin),
    ].join("\n"),
  );

/**
 * Same links in both representations: the HTML `not-found` page renders this
 * list too, so a dead URL leads to the same recovery paths either way.
 */
export const notFoundRecoveryLinks = [
  { href: "/", label: "Home", text: "what the CRM is and how to start" },
  { href: "/docs", label: "Docs", text: "data sources, objects, plugins, agents and the API" },
  { href: "/llms.txt", label: "/llms.txt", text: "site overview for agents" },
  { href: "/sitemap.xml", label: "/sitemap.xml", text: "every indexable URL" },
  { href: "/openapi.json", label: "/openapi.json", text: "the JSON API spec" },
  { href: "/contact", label: "Contact", text: "how to reach a human" },
] satisfies ProseListItem[];

export const renderNotFoundMarkdown = (pathname: string, origin: string): string =>
  withTrailingNewline(
    [
      "# 404 — Page not found",
      "",
      `> \`${pathname}\` does not exist on ${origin}.`,
      "",
      "Try one of these instead:",
      "",
      renderList(notFoundRecoveryLinks, origin),
    ].join("\n"),
  );
