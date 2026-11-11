import "server-only";

import { notFound } from "next/navigation";

import { refusalReasonOf } from "@repo/contract/error-data";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";
import { fetchQuery, orpc } from "@/orpc/server";

import { requireUser } from "./require-user";

/**
 * Each page calls it too: a layout can't know the pathname and isn't rendered again within the
 * workspace. Not a member and no such slug are the same not-found. The summary is settled in the
 * request's query client, so every page renders the viewer's role (useMayCall) as the browser
 * hydrates it.
 */
export const requireMember = async (
  workspace: string,
  next: `/${string}`,
): Promise<WorkspaceSummary> => {
  if (!isWorkspaceSlug(workspace)) {
    notFound();
  }
  await requireUser({ next });
  try {
    return await fetchQuery(orpc.workspace.get.queryOptions({ input: { workspace } }));
  } catch (error) {
    if (refusalReasonOf(error) === "not-a-member") {
      notFound();
    }
    throw error;
  }
};
