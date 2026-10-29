import "server-only";

import { cache } from "react";
import { notFound } from "next/navigation";
import { membershipBySlug } from "@repo/service/workspace/resolve-workspace";

import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";
import { orpcIn } from "@/orpc/server";

import { requireUser } from "./require-user";

/**
 * The person's membership of the workspace with this slug (null: none), as every call in it
 * checks it (`membershipBySlug`). Once per request: the layout and the page both gate.
 */
const membershipOf = cache(membershipBySlug);

/**
 * The gate of a workspace's pages, which each page and the workspace's layout call (a layout
 * can't know the pathname, and isn't rendered again by a navigation within the workspace). A
 * first segment that isn't a slug is no page at all; signed out, the viewer signs in and comes
 * back to `next`; a workspace they aren't a member of — removed from it, or none has that slug —
 * is not found, the same either way. Returns the procedures in that workspace.
 */
export const requireMember = async (workspace: string, next: `/${string}`) => {
  if (!isWorkspaceSlug(workspace)) {
    notFound();
  }
  const session = await requireUser(next);
  if ((await membershipOf(session.user.id, workspace)) === null) {
    notFound();
  }
  return orpcIn(workspace);
};
