import { connection } from "next/server";

import { APP_URL } from "@repo/service/auth/app-url";
import { MARKDOWN_CONTENT_TYPE } from "@/lib/agent/accept";
import { renderLlmsTxt } from "@/lib/agent/llms-txt";
import { getDocPages, getProsePages } from "@/lib/source";

// At request time, so its MCP and API URLs name the server's APP_URL rather than the build's.
export const GET = async () => {
  await connection();
  return new Response(renderLlmsTxt(getDocPages(), getProsePages(), APP_URL), {
    headers: {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Content-Type": MARKDOWN_CONTENT_TYPE,
    },
  });
};
