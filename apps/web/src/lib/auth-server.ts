import { cache } from "react";
import { headers } from "next/headers";
import { auth } from "@repo/service/auth/auth";

/**
 * RSC-only session helper. It reads `next/headers`, so it lives in the web app
 * rather than @repo/service — keeping the service transport-agnostic. React
 * `cache` dedupes the lookup within a single request, so a page's own auth gate
 * and the oRPC context prefetch share one session resolution.
 */
export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));
