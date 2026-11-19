import type { MetadataRoute } from "next";

import { siteConfig } from "@/lib/site-config";
import { prosePages, source } from "@/lib/source";

const sitemap = () => {
  const staticRoutes = ["", ...prosePages.getPages().map((page) => page.url)].map((path) => ({
    url: `${siteConfig.url}${path}`,
  }));

  const docsRoutes = source.getPages().map((page) => ({
    lastModified: page.data.modified,
    url: `${siteConfig.url}${page.url}`,
  }));

  return [...staticRoutes, ...docsRoutes] satisfies MetadataRoute.Sitemap;
};

export default sitemap;
