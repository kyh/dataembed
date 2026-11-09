// The copilot calls procedures on the server, so the page hears of its writes only through this.
import type { QueryClient } from "@tanstack/react-query";

import type { AgentCall } from "@repo/contract/agent-catalog";
import { invalidationsOf, leavesWorkspace } from "@repo/contract/agent-catalog";

import { invalidateReads } from "./query-client";

/**
 * A call that left or deleted the workspace calls `leave` instead: the rest went with it. A failed
 * one (held for approval, refused) can't have left, and only invalidates.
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
