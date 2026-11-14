import {
  defineCollections,
  defineConfig,
  defineDocs,
  frontmatterSchema,
} from "fumadocs-mdx/config";
import { z } from "zod";

import { CATALOG_COMPONENTS } from "./src/lib/docs/catalog-components";

/** YAML reads `2026-10-27` as a Date; a quoted one stays a string. */
const day = z.union([z.date(), z.iso.date().transform((value) => new Date(value))]);

export const docs = defineDocs({
  docs: {
    // Embeds each page's Markdown at build time for the text/markdown representation. The
    // tables built from the contract stay placeholders there, filled in when it is served.
    postprocess: { includeProcessedMarkdown: { mdxAsPlaceholder: [...CATALOG_COMPONENTS] } },
    // `lastModified` is hand-set in each page's frontmatter (`lastModified: 2026-10-27`):
    // the sitemap's lastmod, og:modifiedTime and the TechArticle's dateModified.
    // Required, so a page without one fails the build rather than shipping with no
    // date. Bump it when the page's content changes.
    schema: frontmatterSchema.extend({ lastModified: day }),
  },
});

/**
 * The site's prose pages (about, contact, privacy, terms), each served at its file's name and, for
 * `Accept: text/markdown`, as its processed Markdown.
 */
export const pages = defineCollections({
  dir: "content/pages",
  // Plain headings: their in-page links resolve by GitHub's slugs, as the HTML ids do.
  postprocess: { includeProcessedMarkdown: { headingIds: false } },
  schema: z.object({
    description: z.string(),
    /** The page's `<h1>`; `title` is its `<title>`, to which the layout appends the site name. */
    heading: z.string(),
    /** A legal document: the legal pages switch between each other, and each shows its date. */
    legal: z.object({ revised: day, revisedLabel: z.string() }).optional(),
    schemaType: z.enum(["AboutPage", "ContactPage", "WebPage"]),
    title: z.string(),
  }),
  type: "doc",
});

export default defineConfig();
