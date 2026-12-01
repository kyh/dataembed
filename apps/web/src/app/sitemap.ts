import type { MetadataRoute } from "next";

import { siteConfig } from "#/lib/site-config.ts";
import { sitePages, source } from "#/lib/source.ts";

const sitemap = () => {
  const staticRoutes = ["", ...sitePages.getPages().map((page) => page.url)].map((path) => ({
    url: `${siteConfig.url}${path}`,
  }));

  const docsRoutes = source.getPages().map((page) => ({
    lastModified: page.data.modified,
    url: `${siteConfig.url}${page.url}`,
  }));

  return [...staticRoutes, ...docsRoutes] satisfies MetadataRoute.Sitemap;
};

export default sitemap;
