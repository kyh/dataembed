/** Query parameters that only track the click and never change the page. */
const TRACKING_PARAMS = new Set(["fbclid", "gclid", "mc_cid", "mc_eid", "msclkid", "ref_src"]);

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/iu;

/**
 * Parses an http(s) URL, accepting a bare domain (`acme.com/about`) as https. Null for anything
 * else (mailto:, javascript:, garbage).
 */
export const parseWebUrl = (input: string): URL | null => {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const candidate = HAS_SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!URL.canParse(candidate)) {
    return null;
  }
  const url = new URL(candidate);
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname.includes(".")) {
    return null;
  }
  return url;
};

/** Hostname without a leading `www.`, lowercased: the identity of a site. */
export const hostKey = (input: string): string | null => {
  const url = parseWebUrl(input);
  return url ? url.hostname.replace(/^www\./u, "") : null;
};

/**
 * Canonical form used to recognize the same page across providers and records: http(s) only,
 * no fragment, no `www.`, no tracking parameters, no trailing slash on paths. Null when the
 * input isn't a web URL.
 */
export const normalizeUrl = (input: string): string | null => {
  const url = parseWebUrl(input);
  if (!url) {
    return null;
  }
  url.hash = "";
  url.hostname = url.hostname.replace(/^www\./u, "");
  const kept = [...url.searchParams].filter(
    ([key]) => !key.startsWith("utm_") && !TRACKING_PARAMS.has(key),
  );
  url.search = new URLSearchParams(kept).toString();
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.replace(/\/+$/u, "");
  }
  return url.toString();
};

/**
 * Identity of a page for dedupe: the normalized URL without its scheme, so the http and https
 * copies of a page are one result. Null when the input isn't a web URL.
 */
export const pageKey = (input: string): string | null =>
  normalizeUrl(input)?.replace(/^https?:\/\//u, "") ?? null;
