import { siteConfig } from "#/lib/site-config.ts";

/**
 * A route handler, not MetadataRoute.Robots, to emit Content-Signal (https://contentsignals.org).
 * App pages use meta noindex, not Disallow: a disallowed path can still be indexed from external
 * links, since crawlers never fetch it to see the noindex.
 */
export const GET = () => {
  const body = [
    "User-agent: *",
    "Content-Signal: search=yes, ai-input=yes, ai-train=yes",
    "Allow: /",
    "",
    `Sitemap: ${siteConfig.url}/sitemap.xml`,
    "",
  ].join("\n");

  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
