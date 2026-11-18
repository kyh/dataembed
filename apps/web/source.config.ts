import { remarkStructureDefaultOptions } from "fumadocs-core/mdx-plugins";
import { defineConfig, defineDocs, frontmatterSchema } from "fumadocs-mdx/config";
import { z } from "zod";

import { prosePageSchema } from "./src/lib/agent/prose-page-schema";
import { CATALOG_COMPONENTS } from "./src/lib/docs/catalog-components";

export const docs = defineDocs({
  docs: {
    postprocess: { includeProcessedMarkdown: { mdxAsPlaceholder: [...CATALOG_COMPONENTS] } },
    schema: frontmatterSchema.extend({
      modified: z.union([z.date(), z.iso.date().transform((day) => new Date(day))]),
    }),
  },
});

// WARNING: Privacy and Terms describe what this code does: re-check a claim against the code before changing either.
export const pages = defineDocs({
  dir: "content/pages",
  docs: {
    postprocess: { includeProcessedMarkdown: { headingIds: false } },
    schema: prosePageSchema,
  },
});

export default defineConfig({
  mdxOptions: {
    remarkStructureOptions: { filterElement: remarkStructureDefaultOptions.filterElement },
  },
});
