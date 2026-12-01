import type { AgentCall } from "@repo/contract/agent-catalog";
import { invalidationsOf, leavesWorkspace } from "@repo/contract/agent-catalog";
import type { QueryClient } from "@tanstack/react-query";

import { invalidateReads } from "./query-client.ts";

/**
 * A call that left or deleted the workspace calls `leave` instead: the rest went with it. A failed
 * one (refused) can't have left, and only invalidates.
 */
export const applyAgentCalls = async (
  queryClient: QueryClient,
  calls: readonly AgentCall[],
  leave: () => void,
) => {
  if (calls.some(({ failed, path }) => !failed && leavesWorkspace(path))) {
    leave();

    return;
  }

  await invalidateReads(queryClient, [
    ...new Set(calls.flatMap(({ path }) => invalidationsOf(path))),
  ]);
};
