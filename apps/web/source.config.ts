import { defineConfig, defineDocs, frontmatterSchema } from "fumadocs-mdx/config";
import { z } from "zod";

import { CATALOG_COMPONENTS } from "./src/lib/docs/catalog-components";

export const docs = defineDocs({
  docs: {
    // Embeds each page's Markdown at build time for the text/markdown representation. The
    // tables built from the contract stay placeholders there, filled in when it is served.
    postprocess: { includeProcessedMarkdown: { mdxAsPlaceholder: [...CATALOG_COMPONENTS] } },
    // `lastModified` is hand-set in each page's frontmatter (`lastModified: 2026-10-27`):
    // the sitemap's lastmod, og:modifiedTime and the TechArticle's dateModified.
    // Required, so a page without one fails the build rather than shipping with no
    // date. Bump it when the page's content changes.
    schema: frontmatterSchema.extend({
      lastModified: z.union([z.date(), z.iso.date().transform((day) => new Date(day))]),
    }),
  },
});

export default defineConfig();
