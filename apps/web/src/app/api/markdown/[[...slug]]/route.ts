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

const estimateTokens = (text: string) => Math.ceil(text.length / 4);

const markdownResponse = (body: string, status: number) =>
  new Response(body, {
    headers: {
      "Cache-Control": status === 200 ? "public, max-age=0, must-revalidate" : "no-store",
      "Content-Type": MARKDOWN_CONTENT_TYPE,
      Vary: "Accept",
      "X-Robots-Tag": "noindex",
      "x-markdown-tokens": String(estimateTokens(body)),
    },
    status,
  });

const renderPage = async (segments: string[], origin: string) => {
  if (segments.length === 0) {
    return renderHomeMarkdown(getSitePages(), origin);
  }

  const prosePage = findProsePage(`/${segments.join("/")}`);

  if (prosePage) {
    return renderProsePageMarkdown(
      prosePage.data,
      await prosePage.data.getText("processed"),
      origin,
    );
  }

  const [first, ...docSlug] = segments;
  const doc = first === "docs" ? source.getPage(docSlug) : undefined;

  return doc
    ? renderDocMarkdown(
        { description: doc.data.description, title: doc.data.title },
        await renderCatalogPlaceholders(await doc.data.getText("processed")),
        origin,
      )
    : undefined;
};

export const GET = async (
  _request: Request,
  { params }: RouteContext<"/api/markdown/[[...slug]]">,
) => {
  const { slug = [] } = await params;
  const markdown = await renderPage(slug, APP_URL);

  return markdown === undefined
    ? markdownResponse(renderNotFoundMarkdown(`/${slug.join("/")}`, APP_URL), 404)
    : markdownResponse(markdown, 200);
};
