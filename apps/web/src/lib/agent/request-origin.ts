/** A bare host (`crm.example.com`, `127.0.0.1:3000`, `[::1]:3000`): no path, user or spaces. */
const HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/iu;

/** The first value of a comma-joined forwarding header (`a.com, proxy.internal` → `a.com`). */
const firstValue = (value: string | null): string | undefined =>
  value?.split(",")[0]?.trim() || undefined;

/**
 * The origin a request was made to, for documents that tell agents where this deployment's API
 * lives. A reverse proxy's `X-Forwarded-Host`/`-Proto` win over the URL the server saw (which may
 * be its internal address); malformed values are ignored rather than echoed into the document.
 */
export const requestOrigin = (request: Request): string => {
  const url = new URL(request.url);
  const host = firstValue(request.headers.get("x-forwarded-host"));
  const proto = firstValue(request.headers.get("x-forwarded-proto"))?.toLowerCase();
  const protocol = proto === "http" || proto === "https" ? `${proto}:` : url.protocol;
  if (host && HOST.test(host)) {
    return `${protocol}//${host.toLowerCase()}`;
  }
  return `${protocol}//${url.host}`;
};
