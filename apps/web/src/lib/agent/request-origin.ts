/** A bare host (`crm.example.com`, `127.0.0.1:3000`, `[::1]:3000`): no path, user or spaces. */
const HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/iu;

/** The first value of a comma-joined forwarding header (`a.com, proxy.internal` → `a.com`). */
const firstValue = (value: string | null): string | undefined =>
  value?.split(",")[0]?.trim() || undefined;

/** What decides which origin to trust; `process.env` in the app, a plain object in tests. */
export interface OriginEnvironment {
  /** The deployment's configured origin (better-auth's base URL). */
  BETTER_AUTH_URL?: string;
  /** Set on Vercel, whose edge sets the forwarding headers itself. */
  VERCEL?: string;
}

/** Vercel's edge sets these; anywhere else a client can send them, so they aren't trusted. */
const forwardedOrigin = (request: Request, url: URL): string => {
  const host = firstValue(request.headers.get("x-forwarded-host"));
  const proto = firstValue(request.headers.get("x-forwarded-proto"))?.toLowerCase();
  const protocol = proto === "http" || proto === "https" ? `${proto}:` : url.protocol;
  return host && HOST.test(host)
    ? `${protocol}//${host.toLowerCase()}`
    : `${protocol}//${url.host}`;
};

/** The origin of a configured URL, when it is a valid web URL. */
const configuredOrigin = (value: string | undefined): string | undefined => {
  if (!value) {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
};

const deploymentEnvironment = (): OriginEnvironment => ({
  BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
  VERCEL: process.env.VERCEL,
});

/**
 * The origin a request was made to, for documents that tell agents where this deployment's API
 * lives (`llms.txt`, the Markdown pages — both publicly cacheable). On Vercel its edge's
 * `X-Forwarded-Host`/`-Proto` win over the internal URL the server saw; anywhere else those
 * headers are whatever the client sent, so the configured `BETTER_AUTH_URL` is used, else the
 * request URL. Malformed values are ignored rather than echoed into the document.
 */
export const requestOrigin = (
  request: Request,
  environment: OriginEnvironment = deploymentEnvironment(),
): string => {
  const url = new URL(request.url);
  if (environment.VERCEL) {
    return forwardedOrigin(request, url);
  }
  return configuredOrigin(environment.BETTER_AUTH_URL) ?? `${url.protocol}//${url.host}`;
};
