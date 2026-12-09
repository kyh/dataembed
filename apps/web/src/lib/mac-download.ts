import { z } from "zod";

import { siteConfig } from "./site-config.ts";

export const LATEST_RELEASE_URL = `${siteConfig.repository}/releases/latest`;

export const LATEST_RELEASE_API_URL = "https://api.github.com/repos/kyh/dataembed/releases/latest";

/** What /download/mac reads of GitHub's latest release. */
export const latestReleaseSchema = z.object({
  assets: z.array(
    z.object({ browser_download_url: z.url({ protocol: /^https$/u }), name: z.string() }),
  ),
});

type LatestRelease = z.infer<typeof latestReleaseSchema>;

/** The latest release's universal DMG, or its release page when there is no such DMG to name. */
export const dmgUrlOf = (release: LatestRelease | null) =>
  release?.assets.find(({ name }) => name.endsWith("-universal.dmg"))?.browser_download_url ??
  LATEST_RELEASE_URL;
