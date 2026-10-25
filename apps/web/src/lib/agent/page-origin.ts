import "server-only";

import { headers } from "next/headers";

import { requestOrigin } from "./request-origin";

/**
 * `requestOrigin` for a page render, which has the request's headers but not its URL: the URL is
 * rebuilt from the Host header. Plain http is right for that fallback alone — off localhost a
 * deployment sets `BETTER_AUTH_URL` (or runs on Vercel), and that origin wins.
 */
export const pageOrigin = async (): Promise<string> => {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host") ?? "localhost";
  return requestOrigin(new Request(`http://${host}/`, { headers: requestHeaders }));
};
