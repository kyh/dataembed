import { siteConfig } from "@/lib/site-config";

import { agentEndpoints, siteIntroParagraphs, siteSummary, whenToUse } from "./site-overview";
import type { ProseBlock, ProseListItem, ProsePage } from "./site-pages";
import { parseInline, prosePages } from "./site-pages";

/** In-page anchors (`#…`) stay relative: they point into the document they sit in. */
export const absoluteUrl = (path: string): string =>
  path.startsWith("http") || path.startsWith("mailto:") || path.startsWith("#")
    ? path
    : `${siteConfig.url}${path}`;

/** Prose text back to Markdown, with on-site links made absolute so the text stands alone. */
export const renderInline = (text: string): string =>
  parseInline(text)
    .map((span) => {
      if (span.kind === "strong") {
        return `**${span.text}**`;
      }
      if (span.kind === "link") {
        return `[${span.text}](${absoluteUrl(span.href)})`;
      }
      return span.text;
    })
    .join("");

const renderListItem = (item: ProseListItem): string => {
  if (item.label === undefined) {
    return `- ${renderInline(item.text)}`;
  }
  const label = item.href ? `[${item.label}](${absoluteUrl(item.href)})` : `**${item.label}**`;
  return item.text ? `- ${label}: ${renderInline(item.text)}` : `- ${label}`;
};

export const renderList = (items: ProseListItem[]): string => items.map(renderListItem).join("\n");

const tableRow = (cells: string[]): string =>
  `| ${cells.map((cell) => renderInline(cell).replaceAll("|", "\\|")).join(" | ")} |`;

/** A GFM pipe table: header row, delimiter row, then one row per entry. */
const renderTable = (columns: string[], rows: string[][]): string =>
  [tableRow(columns), tableRow(columns.map(() => "---")), ...rows.map(tableRow)].join("\n");

const renderBlock = (block: ProseBlock): string => {
  if (block.kind === "heading") {
    return `${block.level === 3 ? "###" : "##"} ${block.text}`;
  }
  if (block.kind === "list") {
    return renderList(block.items);
  }
  if (block.kind === "table") {
    return renderTable(block.columns, block.rows);
  }
  if (block.kind === "divider") {
    return "---";
  }
  return renderInline(block.text);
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
      ...(page.dateline ? [renderInline(page.dateline), ""] : []),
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
  { href: "/", label: "Home", text: "what the CRM is and how to start" },
  { href: "/docs", label: "Docs", text: "data sources, objects, plugins, agents and the API" },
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
