import type { MetadataRoute } from "next";

import { siteConfig } from "#/lib/site-config.ts";

/**
 * The web app manifest (`/manifest.webmanifest`, linked from every page). The favicon, icon and
 * Apple touch icon are files beside it (`favicon.ico`, `icon.svg`, `apple-icon.png`); the
 * install icons live in `public/favicon/`.
 */
const manifest = () =>
  ({
    background_color: "#000000",
    display: "standalone",
    icons: [
      {
        purpose: "maskable",
        sizes: "192x192",
        src: "/favicon/web-app-manifest-192x192.png",
        type: "image/png",
      },
      {
        purpose: "maskable",
        sizes: "512x512",
        src: "/favicon/web-app-manifest-512x512.png",
        type: "image/png",
      },
    ],
    name: siteConfig.name,
    short_name: siteConfig.name,
    theme_color: "#000000",
  }) satisfies MetadataRoute.Manifest;

export default manifest;
