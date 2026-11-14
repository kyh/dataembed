/** Copilot threads; what each says streams from the relay (`agent/relay.ts`). */
import { agentUnavailableReason } from "../agent/availability";
import { followThread } from "../agent/relay";
import { deploymentAgentRuntime } from "../agent/runtime";
import {
  deleteThread,
  getThread,
  interruptThread,
  listThreads,
  sendThreadMessage,
  startThread,
} from "../agent/sessions";
import { os, requireWorkspace } from "../orpc";

const inWorkspace = os.agent.use(requireWorkspace);

export const agentRouter = {
  delete: inWorkspace.delete.handler(async ({ context, input }) => ({
    thread: await deleteThread(deploymentAgentRuntime(), context.workspace, input.thread),
  })),
  get: inWorkspace.get.handler(async ({ context, input }) => ({
    thread: await getThread(context.workspace, input.thread),
  })),
  interrupt: inWorkspace.interrupt.handler(async ({ context, input }) => ({
    thread: await interruptThread(deploymentAgentRuntime(), context.workspace, input.thread),
  })),
  list: inWorkspace.list.handler(async ({ context }) => ({
    threads: await listThreads(context.workspace),
    unavailable: agentUnavailableReason(),
  })),
  sendMessage: inWorkspace.sendMessage.handler(async ({ context, input }) => ({
    thread: await sendThreadMessage(deploymentAgentRuntime(), context.workspace, input),
  })),
  start: inWorkspace.start.handler(async ({ context, input }) => ({
    thread: await startThread(deploymentAgentRuntime(), context.workspace, input.workspace, input),
  })),
  threadEvents: inWorkspace.threadEvents.handler(({ context, input, lastEventId, signal }) =>
    followThread(deploymentAgentRuntime(), context.workspace, input.thread, {
      lastEventId,
      signal,
    }),
  ),
};
