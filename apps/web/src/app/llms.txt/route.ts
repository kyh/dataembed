import { MARKDOWN_CONTENT_TYPE } from "@/lib/agent/accept";
import { renderLlmsTxt } from "@/lib/agent/llms-txt";
import { requestOrigin } from "@/lib/agent/request-origin";
import { getDocPages } from "@/lib/source";

// Built per request: its MCP and API URLs name the deployment that serves it. Not cached by shared
// caches, which key on the URL and could hand one host's copy (from a forwarded host header) to
// agents asking another.
export const GET = (request: Request) =>
  new Response(renderLlmsTxt(getDocPages(), requestOrigin(request)), {
    headers: {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Content-Type": MARKDOWN_CONTENT_TYPE,
    },
  });
