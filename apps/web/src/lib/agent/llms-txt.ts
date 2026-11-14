import { siteConfig } from "@/lib/site-config";

import type { PageLink } from "./markdown";
import { pageLinks, renderList, withTrailingNewline } from "./markdown";
import { agentEndpoints, siteIntroParagraphs, siteSummary, whenToUse } from "./site-overview";

/**
 * `/llms.txt`, to the llmstxt.org format: an H1, a blockquote summary, then
 * free-form prose with no headings, then H2-delimited link lists. The
 * when-to-use guidance sits in the prose block because the spec reserves H2
 * sections for link lists.
 */
export const renderLlmsTxt = (docs: PageLink[], prosePages: PageLink[], origin: string): string =>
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
      "The home page, the docs and every page under Pages below also answer `Accept: text/markdown` with a Markdown version of themselves.",
      "",
      "## Docs",
      "",
      renderList(pageLinks(docs), origin),
      "",
      "## API",
      "",
      renderList(agentEndpoints, origin),
      "",
      "## Pages",
      "",
      renderList(pageLinks(prosePages), origin),
    ].join("\n"),
  );
