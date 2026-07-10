import type { MetadataRoute } from "next";

import { siteConfig } from "@/lib/site-config";
import { source } from "@/lib/source";

const sitemap = (): MetadataRoute.Sitemap => {
  const staticRoutes = ["", "/privacy", "/terms"].map((path) => ({
    url: `${siteConfig.url}${path}`,
  }));

  const docsRoutes = source.getPages().map((page) => ({
    url: `${siteConfig.url}${page.url}`,
  }));

  return [...staticRoutes, ...docsRoutes];
};

export default sitemap;
