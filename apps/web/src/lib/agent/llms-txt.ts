import { siteConfig } from "#/lib/site-config.ts";

import type { PageIndex } from "./markdown.ts";
import { pageLinks, renderList, withTrailingNewline } from "./markdown.ts";
import {
  agentEndpoints,
  markdownVersions,
  siteIntroParagraphs,
  siteSummary,
  whenToUse,
} from "./site-overview.ts";

/**
 * `/llms.txt`, to the llmstxt.org format: an H1, a blockquote summary, then
 * free-form prose with no headings, then H2-delimited link lists, the last
 * `Optional` (what an agent short of context may skip). The when-to-use
 * guidance sits in the prose block because the spec reserves H2 sections for
 * link lists.
 */
export const renderLlmsTxt = ({ docs, pages }: PageIndex, origin: string) =>
  withTrailingNewline(
    [
      `# ${siteConfig.name}`,
      "",
      `> ${siteSummary}`,
      "",
      ...siteIntroParagraphs.flatMap((paragraph) => [paragraph, ""]),
      `**When to use ${siteConfig.name}:**`,
      "",
      renderList(whenToUse(origin), origin),
      "",
      markdownVersions,
      "",
      "## Docs",
      "",
      renderList(pageLinks(docs), origin),
      "",
      "## API",
      "",
      renderList(agentEndpoints, origin),
      "",
      "## Optional",
      "",
      renderList(pageLinks(pages), origin),
    ].join("\n"),
  );
