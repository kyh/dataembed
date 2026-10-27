import type { MetadataRoute } from "next";

import { prosePages } from "@/lib/agent/site-pages";
import { siteConfig } from "@/lib/site-config";
import { source } from "@/lib/source";

const sitemap = (): MetadataRoute.Sitemap => {
  const staticRoutes = ["", ...prosePages.map((page) => page.path)].map((path) => ({
    url: `${siteConfig.url}${path}`,
  }));

  const docsRoutes = source.getPages().map((page) => ({
    lastModified: page.data.lastModified,
    url: `${siteConfig.url}${page.url}`,
  }));

  return [...staticRoutes, ...docsRoutes];
};

export default sitemap;
