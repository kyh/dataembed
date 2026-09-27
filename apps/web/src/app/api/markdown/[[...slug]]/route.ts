import { MARKDOWN_CONTENT_TYPE } from "@/lib/agent/accept";
import {
  renderDocMarkdown,
  renderHomeMarkdown,
  renderNotFoundMarkdown,
  renderProsePageMarkdown,
} from "@/lib/agent/markdown";
import { findProsePage } from "@/lib/agent/site-pages";
import { getDocPages, source } from "@/lib/source";

interface MarkdownParams {
  params: Promise<{ slug?: string[] }>;
}

/**
 * The Markdown half of every page's content negotiation. `src/proxy.ts`
 * rewrites here when a client prefers `text/markdown`; nothing links to
 * `/api/markdown/*` and it is not a public contract. Pages with no Markdown
 * representation (the app itself, sign-in) answer 404 with recovery links.
 */
const buildBody = async (segments: string[]): Promise<{ body: string; status: number }> => {
  if (segments.length === 0) {
    return { body: renderHomeMarkdown(getDocPages()), status: 200 };
  }

  const pathname = `/${segments.join("/")}`;

  const prosePage = findProsePage(pathname);
  if (prosePage) {
    return { body: renderProsePageMarkdown(prosePage), status: 200 };
  }

  const [first, ...docSlug] = segments;
  const doc = first === "docs" ? source.getPage(docSlug) : undefined;
  if (doc) {
    return {
      body: renderDocMarkdown(
        { description: doc.data.description, title: doc.data.title, url: doc.url },
        await doc.data.getText("processed"),
      ),
      status: 200,
    };
  }

  return { body: renderNotFoundMarkdown(pathname), status: 404 };
};

export const GET = async (_request: Request, { params }: MarkdownParams) => {
  const { slug = [] } = await params;
  const { body, status } = await buildBody(slug);

  return new Response(body, {
    headers: {
      "Cache-Control":
        status === 200
          ? "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400"
          : "no-store",
      "Content-Type": MARKDOWN_CONTENT_TYPE,
      Vary: "Accept",
    },
    status,
  });
};
