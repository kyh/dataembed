import { cache } from "react";
import { headers } from "next/headers";
import { auth } from "@repo/api/auth/auth";

/**
 * RSC-only session helper. It reads `next/headers`, so it lives in the web app
 * rather than @repo/api — keeping the API package transport-agnostic. React
 * `cache` dedupes the lookup within a single request, so a page's own auth gate
 * and the tRPC context prefetch share one session resolution.
 */
export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));
