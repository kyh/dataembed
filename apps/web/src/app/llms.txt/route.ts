import { connection } from "next/server";

import { APP_URL } from "@repo/service/auth/app-url";
import { renderLlmsTxt } from "@/lib/agent/llms-txt";
import { getSitePages } from "@/lib/source";

export const GET = async () => {
  await connection();

  return new Response(renderLlmsTxt(getSitePages(), APP_URL), {
    headers: {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
};
