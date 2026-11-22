import { agentUnavailableReason } from "../agent/availability";
import { deploymentAgentRuntime } from "../agent/runtime";
import { os, requireWorkspace } from "../orpc";
import { followThread } from "./relay";
import {
  deleteThread,
  getThread,
  interruptThread,
  listThreads,
  sendThreadMessage,
  startThread,
} from "./threads";

const inWorkspace = os.threads.use(requireWorkspace);

export const threadRouter = {
  delete: inWorkspace.delete.handler(async ({ context, input }) => ({
    thread: await deleteThread(deploymentAgentRuntime(), context.workspace, input.threadId),
  })),
  events: inWorkspace.events.handler(({ context, input, lastEventId, signal }) =>
    followThread(deploymentAgentRuntime(), context.workspace, input.threadId, {
      lastEventId,
      signal,
    }),
  ),
  get: inWorkspace.get.handler(async ({ context, input }) => ({
    thread: await getThread(context.workspace, input.threadId),
  })),
  interrupt: inWorkspace.interrupt.handler(async ({ context, input }) => ({
    thread: await interruptThread(deploymentAgentRuntime(), context.workspace, input.threadId),
  })),
  list: inWorkspace.list.handler(async ({ context }) => ({
    threads: await listThreads(context.workspace),
    unavailable: agentUnavailableReason(),
  })),
  sendMessage: inWorkspace.sendMessage.handler(({ context, input }) =>
    sendThreadMessage(deploymentAgentRuntime(), context.workspace, input),
  ),
  start: inWorkspace.start.handler(({ context, input }) =>
    startThread(deploymentAgentRuntime(), context.workspace, input),
  ),
};
