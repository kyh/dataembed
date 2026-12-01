import { APP_URL } from "@repo/service/auth/app-url";
import { connection } from "next/server";

import { renderLlmsTxt } from "#/lib/agent/llms-txt.ts";
import { getPageIndex } from "#/lib/source.ts";

export const GET = async () => {
  await connection();

  return new Response(renderLlmsTxt(getPageIndex(), APP_URL), {
    headers: {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
};
