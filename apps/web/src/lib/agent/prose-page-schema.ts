import { z } from "zod";

/** The frontmatter of a page in `content/pages`. */
export const prosePageSchema = z.object({
  /** Under the hero; `label` is set in bold before `text`. */
  dateline: z.object({ label: z.string().optional(), text: z.string() }).optional(),
  description: z.string(),
  /** The page's H1. */
  heading: z.string(),
  schemaType: z.enum(["AboutPage", "ContactPage", "WebPage"]),
  /** `<title>`, to which the layout appends the site name; also its name in link lists. */
  title: z.string(),
});
