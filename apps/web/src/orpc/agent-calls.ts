/*
 * What an agent's finished calls do to the page beside it: the copilot calls the app's procedures
 * on the server, so nothing on the page knows of them otherwise. Each finished write invalidates
 * what its procedure's access declares, as the app's own mutation of it does; plugin UI reaches
 * this through the host (`useHost().applyAgentCalls`).
 */
import type { QueryClient } from "@tanstack/react-query";

import type { ProcedurePath } from "@repo/contract/agent-catalog";
import { invalidationsOf, leavesWorkspace } from "@repo/contract/agent-catalog";

import { invalidateReads } from "./query-client";

/**
 * Invalidates what the procedures at `paths` changed. A read changes nothing. One that left or
 * deleted the workspace calls `leave` instead (the page opens the app's entry): what the others
 * changed is gone with the workspace.
 */
export const applyAgentCalls = async (
  queryClient: QueryClient,
  paths: readonly ProcedurePath[],
  leave: () => void,
) => {
  if (paths.some((path) => leavesWorkspace(path))) {
    leave();
    return;
  }
  await invalidateReads(queryClient, [...new Set(paths.flatMap((path) => invalidationsOf(path)))]);
};
