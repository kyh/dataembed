import { formatPinnedLongDate } from "@repo/datagrid/lib/data-grid-values";
import { APP_URL } from "@repo/service/auth/app-url";
import { MARKDOWN_CONTENT_TYPE } from "@/lib/agent/accept";
import {
  renderHomeMarkdown,
  renderNotFoundMarkdown,
  renderPageMarkdown,
} from "@/lib/agent/markdown";
import { renderCatalogPlaceholders } from "@/lib/docs/catalog-tables";
import { getDocPages, getProsePages, proseSource, source } from "@/lib/source";

/**
 * `src/proxy.ts` rewrites here when a client prefers `text/markdown`; nothing links to
 * `/api/markdown/*` and it is not a public contract. An unknown page is a 404 with recovery links.
 */
const buildBody = async (
  segments: string[],
  origin: string,
): Promise<{ body: string; status: number }> => {
  if (segments.length === 0) {
    return { body: renderHomeMarkdown(getDocPages(), getProsePages(), origin), status: 200 };
  }

  const prosePage = proseSource.getPage(segments);
  if (prosePage) {
    const { description, heading, legal } = prosePage.data;
    return {
      body: renderPageMarkdown(
        {
          dateline: legal && `**${legal.revisedLabel}** ${formatPinnedLongDate(legal.revised)}`,
          description,
          heading,
        },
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
      body: renderPageMarkdown(
        { description: doc.data.description, heading: doc.data.title },
        await renderCatalogPlaceholders(await doc.data.getText("processed")),
        origin,
      ),
      status: 200,
    };
  }

  return { body: renderNotFoundMarkdown(`/${segments.join("/")}`, origin), status: 404 };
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
