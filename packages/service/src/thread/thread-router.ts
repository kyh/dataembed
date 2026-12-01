import { agentUnavailableReason } from "../agent/availability.ts";
import { deploymentAgentRuntime } from "../agent/runtime.ts";
import { os, requireWorkspace } from "../orpc.ts";
import { followThread } from "./relay.ts";
import {
  deleteThread,
  getThread,
  interruptThread,
  listThreads,
  sendThreadMessage,
  startThread,
} from "./threads.ts";

const inWorkspace = os.threads.use(requireWorkspace);

export const threadRouter = {
  delete: inWorkspace.delete.handler(async ({ context, input }) => ({
    thread: await deleteThread(deploymentAgentRuntime(), context.workspace, input.threadId),
  })),
  events: inWorkspace.events.handler(
    async ({ context, input, lastEventId, signal }) =>
      await followThread(deploymentAgentRuntime(), context.workspace, input.threadId, {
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
  sendMessage: inWorkspace.sendMessage.handler(
    async ({ context, input }) =>
      await sendThreadMessage(deploymentAgentRuntime(), context.workspace, input),
  ),
  start: inWorkspace.start.handler(
    async ({ context, input }) =>
      await startThread(deploymentAgentRuntime(), context.workspace, input),
  ),
};
