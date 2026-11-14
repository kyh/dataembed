import { siteConfig } from "@/lib/site-config";

import { agentEndpoints, siteIntroParagraphs, siteSummary, whenToUse } from "./site-overview";

/** A link list's entry: a bold label or a link, then optional Markdown text. */
export type ProseListItem =
  | { label: string; href?: string; text?: string }
  | { label?: undefined; href?: undefined; text: string };

/**
 * Agent-facing documents link to the deployment serving them: a preview must not send agents, and
 * their API keys, elsewhere. `origin` has no trailing slash; in-page anchors stay relative.
 */
export const absoluteUrl = (path: string, origin: string): string =>
  path.startsWith("http") || path.startsWith("mailto:") || path.startsWith("#")
    ? path
    : `${origin}${path}`;

const renderListItem = (item: ProseListItem, origin: string): string => {
  if (item.label === undefined) {
    return `- ${item.text}`;
  }
  const label = item.href
    ? `[${item.label}](${absoluteUrl(item.href, origin)})`
    : `**${item.label}**`;
  return item.text ? `- ${label}: ${item.text}` : `- ${label}`;
};

export const renderList = (items: ProseListItem[], origin: string): string =>
  items.map((item) => renderListItem(item, origin)).join("\n");

const gfmRow = (cells: readonly string[]) =>
  `| ${cells.map((cell) => cell.replaceAll(/\s+/gu, " ").replaceAll("|", String.raw`\|`)).join(" | ")} |`;

/** Pipes escaped and whitespace runs made one space, so no cell breaks its table. */
export const gfmTable = (columns: readonly string[], rows: readonly (readonly string[])[]) =>
  [gfmRow(columns), gfmRow(columns.map(() => "---")), ...rows.map(gfmRow)].join("\n");

export const withTrailingNewline = (body: string): string => `${body.trimEnd()}\n`;

const footerLine = (origin: string): string =>
  `[${siteConfig.name}](${origin}) · [All pages](${absoluteUrl("/sitemap.xml", origin)}) · [llms.txt](${absoluteUrl("/llms.txt", origin)})`;

export interface PageLink {
  title: string;
  description?: string;
  url: string;
}

export const pageLinks = (pages: PageLink[]): ProseListItem[] =>
  pages.map((page) => ({ href: page.url, label: page.title, text: page.description }));

interface PageHeader {
  heading: string;
  description?: string;
  /** Markdown, under the description. */
  dateline?: string;
}

/** A docs or prose page: its header, then the body its MDX was processed into. */
export const renderPageMarkdown = (page: PageHeader, body: string, origin: string): string =>
  withTrailingNewline(
    [
      `# ${page.heading}`,
      "",
      ...(page.description ? [`> ${page.description}`, ""] : []),
      ...(page.dateline ? [page.dateline, ""] : []),
      body.trim(),
      "",
      "---",
      "",
      footerLine(origin),
    ].join("\n"),
  );

export const renderHomeMarkdown = (
  docs: PageLink[],
  prosePages: PageLink[],
  origin: string,
): string =>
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
      renderList(pageLinks([...docs, ...prosePages]), origin),
    ].join("\n"),
  );

/** The HTML `not-found` page renders this list too, so both representations recover alike. */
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
