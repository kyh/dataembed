import "server-only";

import { cache } from "react";
import { notFound } from "next/navigation";
import { membershipBySlug } from "@repo/service/workspace/resolve-workspace";

import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";

import { requireUser } from "./require-user";

/** Once per request: the layout and the page both gate. */
const membershipOf = cache(membershipBySlug);

/**
 * Each page calls it too: a layout can't know the pathname and isn't rendered again within the
 * workspace. Not a member and no such slug are the same not-found.
 */
export const requireMember = async (workspace: string, next: `/${string}`): Promise<void> => {
  if (!isWorkspaceSlug(workspace)) {
    notFound();
  }
  const session = await requireUser({ next });
  if ((await membershipOf(session.user.id, workspace)) === null) {
    notFound();
  }
};
