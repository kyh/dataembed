import { generateOpenAPISpec } from "#/orpc/openapi-spec.ts";

export const GET = async () =>
  Response.json(await generateOpenAPISpec(), {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
