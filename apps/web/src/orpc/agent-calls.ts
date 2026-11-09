/*
 * What an agent's finished calls do to the page beside it: the copilot calls the app's procedures
 * on the server, so nothing on the page knows of them otherwise. Each finished write invalidates
 * what its procedure's access declares, failed or not, as the app's own mutation of it does;
 * plugin UI reaches this through the host (`useHost().applyAgentCalls`).
 */
import type { QueryClient } from "@tanstack/react-query";

import type { AgentCall } from "@repo/contract/agent-catalog";
import { invalidationsOf, leavesWorkspace } from "@repo/contract/agent-catalog";

import { invalidateReads } from "./query-client";

/**
 * Invalidates what `calls` changed. A read changes nothing. One that left or deleted the workspace
 * calls `leave` instead (the page opens the app's entry): what the others changed is gone with the
 * workspace. Only one that ran can have left: a failed one (held for approval, refused) only
 * invalidates its reads.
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
