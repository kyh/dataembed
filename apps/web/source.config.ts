import { defineConfig, defineDocs, frontmatterSchema, metaSchema } from "fumadocs-mdx/config";

import { CATALOG_COMPONENTS } from "./src/lib/docs/catalog-components";

// You can customise Zod schemas for frontmatter and `meta.json` here
// see https://fumadocs.vercel.app/docs/mdx/collections#define-docs
export const docs = defineDocs({
  docs: {
    // Each page's last git commit, for the sitemap and the TechArticle's dateModified.
    lastModified: true,
    // Embeds each page's Markdown at build time for the text/markdown representation. The
    // tables built from the contract stay placeholders there, filled in when it is served.
    postprocess: { includeProcessedMarkdown: { mdxAsPlaceholder: [...CATALOG_COMPONENTS] } },
    schema: frontmatterSchema,
  },
  meta: {
    schema: metaSchema,
  },
});

export default defineConfig({
  mdxOptions: {
    // MDX options
  },
});
