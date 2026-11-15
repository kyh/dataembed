import type { MetadataRoute } from "next";

import { siteConfig } from "@/lib/site-config";
import { prosePages, source } from "@/lib/source";

const sitemap = (): MetadataRoute.Sitemap => {
  const staticRoutes = ["", ...prosePages.getPages().map((page) => page.url)].map((path) => ({
    url: `${siteConfig.url}${path}`,
  }));

  const docsRoutes = source.getPages().map((page) => ({
    lastModified: page.data.lastModified,
    url: `${siteConfig.url}${page.url}`,
  }));

  return [...staticRoutes, ...docsRoutes];
};

export default sitemap;
