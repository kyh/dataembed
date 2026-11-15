import { APP_URL } from "@repo/service/auth/app-url";
import { MARKDOWN_CONTENT_TYPE } from "@/lib/agent/accept";
import {
  renderDocMarkdown,
  renderHomeMarkdown,
  renderNotFoundMarkdown,
  renderProsePageMarkdown,
} from "@/lib/agent/markdown";
import { renderCatalogPlaceholders } from "@/lib/docs/catalog-tables";
import { findProsePage, getDocPages, getProsePages, source } from "@/lib/source";

/**
 * `src/proxy.ts` rewrites here when a client prefers `text/markdown`; nothing links to
 * `/api/markdown/*` and it is not a public contract. An unknown page is a 404 with recovery links.
 */
const buildBody = async (
  segments: string[],
  origin: string,
): Promise<{ body: string; status: number }> => {
  if (segments.length === 0) {
    return {
      body: renderHomeMarkdown([...getDocPages(), ...getProsePages()], origin),
      status: 200,
    };
  }

  const pathname = `/${segments.join("/")}`;

  const prosePage = findProsePage(pathname);
  if (prosePage) {
    return {
      body: renderProsePageMarkdown(
        prosePage.data,
        await prosePage.data.getText("processed"),
        origin,
      ),
      status: 200,
    };
  }

  const [first, ...docSlug] = segments;
  const doc = first === "docs" ? source.getPage(docSlug) : undefined;
  if (doc) {
    return {
      body: renderDocMarkdown(
        { description: doc.data.description, title: doc.data.title },
        await renderCatalogPlaceholders(await doc.data.getText("processed")),
        origin,
      ),
      status: 200,
    };
  }

  return { body: renderNotFoundMarkdown(pathname, origin), status: 404 };
};

export const GET = async (
  _request: Request,
  { params }: RouteContext<"/api/markdown/[[...slug]]">,
) => {
  const { slug = [] } = await params;
  const { body, status } = await buildBody(slug, APP_URL);

  return new Response(body, {
    headers: {
      "Cache-Control": status === 200 ? "public, max-age=0, must-revalidate" : "no-store",
      "Content-Type": MARKDOWN_CONTENT_TYPE,
      Vary: "Accept",
    },
    status,
  });
};
