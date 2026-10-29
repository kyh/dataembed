import "server-only";

import { cache } from "react";
import { notFound } from "next/navigation";
import { ORPCError } from "@orpc/client";

import { notAMemberData } from "@repo/contract/error-data";
import { isWorkspaceSlug } from "@repo/contract/workspace/workspace-paths";
import { fetchQuery, orpcIn } from "@/orpc/server";

import { requireUser } from "./require-user";

/**
 * Whether the viewer is a member of the workspace with this slug: `workspace.get` in it, which
 * resolves the workspace the way every call does. Once per request, and in the request's cache,
 * where the pages' own reads of `workspace.get` find it.
 */
const isMember = cache(async (workspace: string) => {
  try {
    await fetchQuery(orpcIn(workspace).workspace.get.queryOptions({ input: {} }));
    return true;
  } catch (error) {
    if (error instanceof ORPCError && notAMemberData.safeParse(error.data).success) {
      return false;
    }
    throw error;
  }
});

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
  await requireUser(next);
  if (!(await isMember(workspace))) {
    notFound();
  }
  return orpcIn(workspace);
};
