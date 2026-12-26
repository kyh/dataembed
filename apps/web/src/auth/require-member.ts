import "server-only";

import { refusalReasonOf } from "@repo/contract/error-data";
import { isWorkspaceSlug, PUBLIC_DEMO_SLUG } from "@repo/contract/workspace/workspace-paths";
import { isORPCError } from "@repo/service/error-status";
import { notFound } from "next/navigation";

import { fetchQuery, orpc } from "#/orpc/server.tsx";

import { requireUser } from "./require-user.ts";

/**
 * For a page the public demo shows too, to someone with no account; `requireMember` guards every
 * other. Each page calls it too: a layout can't know the pathname and isn't rendered again within
 * the workspace. Not a member and no such slug are the same not-found. The summary is settled in
 * the request's query client, so every page renders the viewer's role (useMayCall) as the browser
 * hydrates it.
 */
export const requireReader = async (workspace: string, next: `/${string}`) => {
  if (!isWorkspaceSlug(workspace)) {
    notFound();
  }

  const isPublic = workspace === PUBLIC_DEMO_SLUG;

  if (!isPublic) {
    await requireUser({ next });
  }

  try {
    return await fetchQuery(orpc.workspaces.get.queryOptions({ input: { workspace } }));
  } catch (error) {
    const isUnbuilt = isPublic && isORPCError(error) && error.code === "UNAUTHORIZED";

    if (isUnbuilt || refusalReasonOf(error) === "not-a-member") {
      notFound();
    }

    throw error;
  }
};

/** What only members may open: in the public demo, not found. */
export const requireMember = async (workspace: string, next: `/${string}`) => {
  const summary = await requireReader(workspace, next);
  const { role } = summary.workspace;

  if (role === "visitor") {
    notFound();
  }

  return { ...summary, workspace: { ...summary.workspace, role } };
};
