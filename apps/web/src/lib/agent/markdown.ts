import { siteConfig } from "@/lib/site-config";

import { agentEndpoints, siteIntroParagraphs, siteSummary, whenToUse } from "./site-overview";

/**
 * Agent-facing documents link to the deployment serving them: a preview must not send agents, and
 * their API keys, elsewhere. `origin` has no trailing slash; in-page anchors stay relative.
 */
export const absoluteUrl = (path: string, origin: string): string =>
  path.startsWith("http") || path.startsWith("mailto:") || path.startsWith("#")
    ? path
    : `${origin}${path}`;

/** Markdown with its on-site links made absolute, so the text stands alone. */
const absoluteLinks = (markdown: string, origin: string): string =>
  markdown.replaceAll(/\]\((?<path>\/[^)\s]*)\)/gu, (_link, path: string) => `](${origin}${path})`);

export type ProseListItem =
  | { label: string; href?: string; text?: string }
  | { label?: undefined; href?: undefined; text: string };

const renderListItem = (item: ProseListItem): string => {
  if (item.label === undefined) {
    return `- ${item.text}`;
  }
  const label = item.href ? `[${item.label}](${item.href})` : `**${item.label}**`;
  return item.text ? `- ${label}: ${item.text}` : `- ${label}`;
};

export const renderList = (items: ProseListItem[], origin: string): string =>
  absoluteLinks(items.map(renderListItem).join("\n"), origin);

const gfmRow = (cells: readonly string[]) =>
  `| ${cells.map((cell) => cell.replaceAll(/\s+/gu, " ").replaceAll("|", String.raw`\|`)).join(" | ")} |`;

/** Pipes escaped and whitespace runs made one space, so no cell breaks its table. */
export const gfmTable = (columns: readonly string[], rows: readonly (readonly string[])[]) =>
  [gfmRow(columns), gfmRow(columns.map(() => "---")), ...rows.map(gfmRow)].join("\n");

export const withTrailingNewline = (body: string): string => `${body.trimEnd()}\n`;

const footerLine = (origin: string): string =>
  `[${siteConfig.name}](${origin}) · [All pages](${absoluteUrl("/sitemap.xml", origin)}) · [llms.txt](${absoluteUrl("/llms.txt", origin)})`;

/** A docs page or a prose page, as a list links it. */
export interface DocPage {
  title: string;
  description?: string;
  url: string;
}

/** The docs, then About, Contact, Privacy and Terms. */
export interface SitePages {
  docs: DocPage[];
  pages: DocPage[];
}

export const pageLinks = (pages: DocPage[]): ProseListItem[] =>
  pages.map((page) => ({ href: page.url, label: page.title, text: page.description }));

export const renderDocMarkdown = (
  doc: Omit<DocPage, "url">,
  body: string,
  origin: string,
): string =>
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

interface ProsePageMarkdown {
  heading: string;
  description: string;
  dateline?: { label?: string; text: string };
}

/** `body` is the page's processed Markdown, whose on-site links are relative as written. */
export const renderProsePageMarkdown = (
  { heading, description, dateline }: ProsePageMarkdown,
  body: string,
  origin: string,
): string => {
  const lead = dateline
    ? `${dateline.label ? `**${dateline.label}** ` : ""}${dateline.text}\n\n`
    : "";
  return renderDocMarkdown(
    { description, title: heading },
    absoluteLinks(lead + body, origin),
    origin,
  );
};

export const renderHomeMarkdown = ({ docs, pages }: SitePages, origin: string): string =>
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
      renderList(pageLinks([...docs, ...pages]), origin),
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
