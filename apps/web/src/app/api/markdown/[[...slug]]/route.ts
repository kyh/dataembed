import { MARKDOWN_CONTENT_TYPE } from "@/lib/agent/accept";
import {
  renderDocMarkdown,
  renderHomeMarkdown,
  renderNotFoundMarkdown,
  renderProsePageMarkdown,
} from "@/lib/agent/markdown";
import { requestOrigin } from "@/lib/agent/request-origin";
import { findProsePage } from "@/lib/agent/site-pages";
import { renderCatalogPlaceholders } from "@/lib/docs/catalog-tables";
import { getDocPages, source } from "@/lib/source";

interface MarkdownParams {
  params: Promise<{ slug?: string[] }>;
}

/**
 * The Markdown half of every page's content negotiation. `src/proxy.ts`
 * rewrites here when a client prefers `text/markdown`; nothing links to
 * `/api/markdown/*` and it is not a public contract. The proxy only sends the
 * paths `hasMarkdownVersion` names; an unknown doc or page under them answers
 * 404 with recovery links.
 */
const buildBody = async (
  segments: string[],
  origin: string,
): Promise<{ body: string; status: number }> => {
  if (segments.length === 0) {
    return { body: renderHomeMarkdown(getDocPages(), origin), status: 200 };
  }

  const pathname = `/${segments.join("/")}`;

  const prosePage = findProsePage(pathname);
  if (prosePage) {
    return { body: renderProsePageMarkdown(prosePage, origin), status: 200 };
  }

  const [first, ...docSlug] = segments;
  const doc = first === "docs" ? source.getPage(docSlug) : undefined;
  if (doc) {
    return {
      body: renderDocMarkdown(
        { description: doc.data.description, title: doc.data.title, url: doc.url },
        await renderCatalogPlaceholders(await doc.data.getText("processed")),
        origin,
      ),
      status: 200,
    };
  }

  return { body: renderNotFoundMarkdown(pathname, origin), status: 404 };
};

export const GET = async (request: Request, { params }: MarkdownParams) => {
  const { slug = [] } = await params;
  // Links point at the deployment serving the page (see `absoluteUrl`).
  const { body, status } = await buildBody(slug, requestOrigin(request));

  return new Response(body, {
    headers: {
      // Its links name the requesting host, so no shared caching (as for /llms.txt).
      "Cache-Control": status === 200 ? "public, max-age=0, must-revalidate" : "no-store",
      "Content-Type": MARKDOWN_CONTENT_TYPE,
      Vary: "Accept",
    },
    status,
  });
};
