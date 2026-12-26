import "server-only";

import { refusalReasonOf } from "@repo/contract/error-data";
import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";
import { notFound } from "next/navigation";

import { fetchQuery, orpc } from "#/orpc/server.tsx";

import { requireUser } from "./require-user.ts";

/**
 * Each page calls it too: a layout can't know the pathname and isn't rendered again within the
 * workspace. Not a member and no such slug are the same not-found. The summary is settled in the
 * request's query client, so every page renders the viewer's role (useMayCall) as the browser
 * hydrates it.
 */
export const requireMember = async (workspace: string, next: `/${string}`) => {
  if (!isWorkspaceSlug(workspace)) {
    notFound();
  }

  await requireUser({ next });

  try {
    return await fetchQuery(orpc.workspaces.get.queryOptions({ input: { workspace } }));
  } catch (error) {
    if (refusalReasonOf(error) === "not-a-member") {
      notFound();
    }

    throw error;
  }
};
