import { env } from "@repo/service/env";

/** A bare host (`crm.example.com`, `127.0.0.1:3000`, `[::1]:3000`): no path, user or spaces. */
const HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/iu;

/** The first value of a comma-joined forwarding header (`a.com, proxy.internal` → `a.com`). */
const firstValue = (value: string | null): string | undefined =>
  value?.split(",")[0]?.trim() || undefined;

interface OriginEnvironment {
  /** `env.ts` keeps only its origin. */
  BETTER_AUTH_URL?: string;
  /** Set on Vercel, whose edge sets the forwarding headers itself. */
  VERCEL?: string;
}

interface RequestLike {
  url: string;
  headers: Headers;
}

/** Vercel's edge sets these; anywhere else a client can send them, so they aren't trusted. */
const forwardedOrigin = (headers: Headers, url: URL): string => {
  const host = firstValue(headers.get("x-forwarded-host"));
  const proto = firstValue(headers.get("x-forwarded-proto"))?.toLowerCase();
  const protocol = proto === "http" || proto === "https" ? `${proto}:` : url.protocol;
  return host && HOST.test(host)
    ? `${protocol}//${host.toLowerCase()}`
    : `${protocol}//${url.host}`;
};

const deploymentEnvironment = (): OriginEnvironment => ({
  BETTER_AUTH_URL: env.BETTER_AUTH_URL,
  VERCEL: process.env.VERCEL,
});

/**
 * For publicly cached documents that tell agents where the API lives. Forwarding headers are
 * trusted on Vercel only; elsewhere `BETTER_AUTH_URL`, else the request URL. Malformed values are
 * ignored rather than echoed into the document.
 */
export const requestOrigin = (
  { url, headers }: RequestLike,
  environment: OriginEnvironment = deploymentEnvironment(),
): string => {
  const parsed = new URL(url);
  if (environment.VERCEL) {
    return forwardedOrigin(headers, parsed);
  }
  return environment.BETTER_AUTH_URL ?? parsed.origin;
};
