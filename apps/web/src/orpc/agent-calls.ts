/*
 * What an agent's finished calls do to the page beside it: the copilot calls the app's procedures
 * on the server, so nothing on the page knows of them otherwise. Each finished write applies its
 * procedure's effects (`mutation-effects.ts`), the way the app's own mutation of it does; plugin UI
 * reaches this through the host (`useHost().applyAgentCalls`).
 */
import type { QueryClient } from "@tanstack/react-query";

import type { ProcedurePath } from "@repo/contract/agent-catalog";
import type { AgentCall } from "@repo/plugin-sdk/app";

import { applyToolCallEffects, effectsOf } from "./mutation-effects";

/** Whether a finished call of the procedure at `path` took the person out of the workspace. */
export const leavesWorkspace = (path: ProcedurePath): boolean =>
  effectsOf(path.join("."))?.leavesWorkspace === true;

/**
 * Applies finished agent calls' effects to the page's reads. A read, or an input the procedure
 * doesn't take, changes nothing. One that left or deleted the workspace calls `leave` instead (the
 * page opens the app's entry): what the others changed is gone with the workspace.
 */
export const applyAgentCalls = async (
  queryClient: QueryClient,
  calls: readonly AgentCall[],
  leave: () => void,
) => {
  if (calls.some((call) => leavesWorkspace(call.path))) {
    leave();
    return;
  }
  await Promise.all(calls.map((call) => applyToolCallEffects(queryClient, call)));
};
