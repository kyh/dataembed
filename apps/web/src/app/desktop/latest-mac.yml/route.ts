import { connection } from "next/server";

import { desktopRelease, feedResponse } from "#/lib/desktop-release.ts";

/**
 * Every shipped Mac app reads its updates here (electron-updater's generic provider), so the URL
 * never moves. A release is static: it changes only through a commit, and so a deploy.
 */
export const GET = async () => {
  if (desktopRelease === null) {
    await connection();
  }

  return feedResponse(desktopRelease);
};
