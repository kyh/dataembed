import { remarkStructureDefaultOptions } from "fumadocs-core/mdx-plugins";
import { defineConfig, defineDocs, frontmatterSchema } from "fumadocs-mdx/config";
import { z } from "zod";

import { prosePageSchema } from "./src/lib/agent/prose-page-schema";
import { CATALOG_COMPONENTS } from "./src/lib/docs/catalog-components";

export const docs = defineDocs({
  docs: {
    // Embeds each page's Markdown at build time for the text/markdown representation. The
    // tables built from the contract stay placeholders there, filled in when it is served.
    postprocess: { includeProcessedMarkdown: { mdxAsPlaceholder: [...CATALOG_COMPONENTS] } },
    // `modified` is hand-set in each page's frontmatter (`modified: 2026-10-27`): the sitemap's
    // lastmod, og:modifiedTime and the TechArticle's dateModified. Required, so a page without
    // one fails the build rather than shipping with no date. Bump it when the page's content
    // changes. Not `lastModified`: fumadocs-mdx writes that key itself, over the frontmatter's.
    schema: frontmatterSchema.extend({
      modified: z.union([z.date(), z.iso.date().transform((day) => new Date(day))]),
    }),
  },
});

// About, Contact, Privacy and Terms. No expressions or components: their Markdown is the
// processed source, where an expression would reach agents as written. Privacy and Terms follow
// General Legal's templates (GDPR-enhanced; JAMS arbitration), adapted so every sentence
// describes what this code does: re-check a claim against the code before changing it.
export const pages = defineDocs({
  dir: "content/pages",
  docs: {
    // Their in-page links use GitHub's anchors, which any Markdown reader derives itself.
    postprocess: { includeProcessedMarkdown: { headingIds: false } },
    schema: prosePageSchema,
  },
});

// Search indexes prose only: the catalog's tables would reach it as their bare tags.
export default defineConfig({
  mdxOptions: {
    remarkStructureOptions: { filterElement: remarkStructureDefaultOptions.filterElement },
  },
});
