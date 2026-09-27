import { siteConfig } from "@/lib/site-config";

import type { DocPage } from "./markdown";
import { renderList } from "./markdown";
import { agentEndpoints, siteIntroParagraphs, siteSummary, whenToUse } from "./site-overview";
import { prosePages } from "./site-pages";

/**
 * `/llms.txt`, to the llmstxt.org format: an H1, a blockquote summary, then
 * free-form prose with no headings, then H2-delimited link lists. The
 * when-to-use guidance sits in the prose block because the spec reserves H2
 * sections for link lists.
 */
export const renderLlmsTxt = (docs: DocPage[]): string => {
  const lines = [
    `# ${siteConfig.name}`,
    "",
    `> ${siteSummary}`,
    "",
    ...siteIntroParagraphs.flatMap((paragraph) => [paragraph, ""]),
    `**When to use ${siteConfig.name}:**`,
    "",
    renderList(whenToUse),
    "",
    "Every page also answers `Accept: text/markdown` with a Markdown version of itself.",
    "",
    "## Docs",
    "",
    renderList(docs.map((doc) => ({ href: doc.url, label: doc.title, text: doc.description }))),
    "",
    "## API",
    "",
    renderList(agentEndpoints),
    "",
    "## Pages",
    "",
    renderList(
      prosePages.map((page) => ({ href: page.path, label: page.title, text: page.description })),
    ),
    "",
    "## Optional",
    "",
    renderList([
      { href: siteConfig.github, label: "Source code", text: "MIT licensed, self-hostable" },
      { href: `${siteConfig.github}/issues`, label: "Issue tracker", text: "bugs and requests" },
    ]),
  ];

  return `${lines.join("\n").trimEnd()}\n`;
};
