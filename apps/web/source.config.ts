import { remarkStructureDefaultOptions } from "fumadocs-core/mdx-plugins";
import { pageSchema } from "fumadocs-core/source/schema";
import { defineConfig, defineDocs } from "fumadocs-mdx/config";
import { z } from "zod";

import { sitePageSchema } from "./src/lib/agent/site-page-schema.ts";
import { CATALOG_COMPONENTS } from "./src/lib/docs/catalog-components.ts";

export const docs = defineDocs({
  docs: {
    postprocess: { includeProcessedMarkdown: { mdxAsPlaceholder: [...CATALOG_COMPONENTS] } },
    schema: pageSchema.extend({
      modified: z.union([z.date(), z.iso.date().transform((day) => new Date(day))]),
    }),
  },
});

// WARNING: Privacy and Terms describe what this code does: re-check a claim against the code before changing either.
export const pages = defineDocs({
  dir: "content/pages",
  docs: {
    postprocess: { includeProcessedMarkdown: { headingIds: false } },
    schema: sitePageSchema,
  },
});

export default defineConfig({
  mdxOptions: {
    remarkStructureOptions: {
      filterElement: (node) => remarkStructureDefaultOptions.filterElement(node),
    },
  },
});
