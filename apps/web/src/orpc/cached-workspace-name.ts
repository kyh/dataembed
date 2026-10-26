import { generateOperationKey } from "@orpc/tanstack-query";
import type { QueryClient } from "@tanstack/react-query";
import { z } from "zod";

/*
 * Read by key path rather than through the `orpc` utils: the RPC link's stale-tab guard needs a
 * workspace's name, and the utils are built on that link.
 */

/** `orpc.workspace.get.key()`: every cached `workspace.get`. */
const WORKSPACE_GET_KEY = generateOperationKey(["workspace", "get"]);
/** `orpc.workspace.list.key()`: every cached `workspace.list`. */
const WORKSPACE_LIST_KEY = generateOperationKey(["workspace", "list"]);

const named = z.object({ id: z.string(), name: z.string() });
const summaryData = z.object({ workspace: named });
const listData = z.object({ workspaces: z.array(named) });

/** `workspaceId`'s name as the query cache has it (`workspace.get`, then `workspace.list`), or null. */
export const cachedWorkspaceName = (
  queryClient: QueryClient,
  workspaceId: string,
): string | null => {
  for (const [, data] of queryClient.getQueriesData({ queryKey: WORKSPACE_GET_KEY })) {
    const summary = summaryData.safeParse(data);
    if (summary.success && summary.data.workspace.id === workspaceId) {
      return summary.data.workspace.name;
    }
  }
  for (const [, data] of queryClient.getQueriesData({ queryKey: WORKSPACE_LIST_KEY })) {
    const list = listData.safeParse(data);
    const found = list.success
      ? list.data.workspaces.find((workspace) => workspace.id === workspaceId)
      : undefined;
    if (found) {
      return found.name;
    }
  }
  return null;
};
