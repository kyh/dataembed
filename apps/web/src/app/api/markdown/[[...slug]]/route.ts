import { APP_URL } from "@repo/service/auth/app-url";
import { MARKDOWN_CONTENT_TYPE } from "@/lib/agent/accept";
import {
  renderDocMarkdown,
  renderHomeMarkdown,
  renderNotFoundMarkdown,
  renderProsePageMarkdown,
} from "@/lib/agent/markdown";
import { renderCatalogPlaceholders } from "@/lib/docs/catalog-tables";
import { findProsePage, getSitePages, source } from "@/lib/source";

const buildBody = async (segments: string[], origin: string) => {
  if (segments.length === 0) {
    return { body: renderHomeMarkdown(getSitePages(), origin), status: 200 } satisfies {
      body: string;
      status: number;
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
    } satisfies { body: string; status: number };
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
    } satisfies { body: string; status: number };
  }

  return { body: renderNotFoundMarkdown(pathname, origin), status: 404 } satisfies {
    body: string;
    status: number;
  };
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
