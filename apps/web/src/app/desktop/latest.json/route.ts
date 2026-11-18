import { connection } from "next/server";

import { desktopRelease, feedResponse } from "@/lib/desktop-release";

/**
 * Every shipped Mac app reads its updates here, so the URL never moves. A release is static: it
 * changes only through a commit, and so a deploy.
 */
export const GET = async () => {
  // Next prerenders a response by rebuilding it around its body, which a 204 can't have.
  if (desktopRelease === null) {
    await connection();
  }
  return feedResponse(desktopRelease);
};
