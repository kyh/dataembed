import { getAuth } from "@repo/service/auth/auth";
import { headers } from "next/headers";
import { cache } from "react";

/**
 * RSC-only session helper. It reads `next/headers`, so it lives in the web app
 * rather than @repo/service — keeping the service transport-agnostic. React
 * `cache` dedupes the lookup within a single request, so a page's own auth gate
 * and the oRPC context prefetch share one session resolution. The request's
 * headers come first: a prerender stops there, before better-auth is made (and
 * touches the database, `getAuth`).
 */
export const getSession = cache(async () => {
  const requestHeaders = await headers();

  return await getAuth().api.getSession({ headers: requestHeaders });
});
