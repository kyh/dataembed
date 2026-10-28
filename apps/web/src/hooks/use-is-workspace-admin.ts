"use client";

import { useQuery, useSuspenseQuery } from "@tanstack/react-query";

import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-contract";
import { isAdminRole } from "@/lib/workspace-role";
import { orpc } from "@/orpc/react";

const selectIsAdmin = (summary: WorkspaceSummary) => isAdminRole(summary.workspace.role);

/**
 * Whether the signed-in person is the workspace's owner or an admin, so admin-only controls are
 * only offered to them. Reads `workspace.get`: a page that uses it prefetches that query settled
 * (`prefetchSettled`), so the server and the hydrating client render the same controls.
 */
export const useIsWorkspaceAdmin = (): boolean =>
  useSuspenseQuery({ ...orpc.workspace.get.queryOptions({ input: {} }), select: selectIsAdmin })
    .data;

/**
 * `useIsWorkspaceAdmin` for what renders outside a page's prefetch (the copilot) or only after a
 * click (a popover): reads `workspace.get` without suspending, and is false until it is known.
 */
export const useIsWorkspaceAdminOnceKnown = (): boolean =>
  useQuery({ ...orpc.workspace.get.queryOptions({ input: {} }), select: selectIsAdmin }).data ??
  false;
