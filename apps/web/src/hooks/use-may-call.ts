"use client";

import { useQuery, useSuspenseQuery } from "@tanstack/react-query";

import type { ContractPath } from "@repo/contract";
import { roleReaches } from "@repo/contract/access";
import type { WorkspaceSummary } from "@repo/contract/workspace/workspace-schema";
import { mayCall } from "@/orpc/procedure-access";
import { orpc } from "@/orpc/client";

const selectRole = (summary: WorkspaceSummary) => summary.workspace.role;

/** The signed-in person's role in the workspace, from `workspace.get` (suspends until known). */
const useRole = () =>
  useSuspenseQuery({ ...orpc.workspace.get.queryOptions({ input: {} }), select: selectRole }).data;

/**
 * Whether the signed-in person may call the procedure at `path` (`mayCall`), so a page offers the
 * control that calls it only to them. Reads `workspace.get`: a page that uses it prefetches that
 * query settled (`prefetchSettled`), so the server and the hydrating client render the same
 * controls.
 */
export const useMayCall = (path: ContractPath): boolean => mayCall(path, useRole());

/**
 * `useMayCall` for what renders outside a page's prefetch (the copilot) or only after a click (a
 * popover): reads `workspace.get` without suspending, and is false until it is known.
 */
export const useMayCallOnceKnown = (path: ContractPath): boolean => {
  const role = useQuery({
    ...orpc.workspace.get.queryOptions({ input: {} }),
    select: selectRole,
  }).data;
  return role !== undefined && mayCall(path, role);
};

/**
 * Whether the signed-in person is an owner or an admin, for the one rule a procedure's declared
 * access can't say because it depends on the input: only they give an object a record key
 * (`objects.update` with `primaryKey`, which the server checks with `assertAdmin`). Every other
 * control asks `useMayCall` about the procedure it calls.
 */
export const useIsWorkspaceAdmin = (): boolean => roleReaches(useRole(), "admin");
