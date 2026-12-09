import { cacheLife } from "next/cache";

import { dmgUrlOf, LATEST_RELEASE_API_URL, latestReleaseSchema } from "#/lib/mac-download.ts";

const latestRelease = async () => {
  "use cache";
  cacheLife("minutes");

  const response = await fetch(LATEST_RELEASE_API_URL, {
    headers: { Accept: "application/vnd.github+json" },
  }).catch(() => null);

  if (response?.ok !== true) {
    return null;
  }

  const parsed = latestReleaseSchema.safeParse(await response.json());

  return parsed.success ? parsed.data : null;
};

/** The Mac app's download link, here for good: the latest GitHub release's DMG. */
export const GET = async () => Response.redirect(dmgUrlOf(await latestRelease()), 307);
