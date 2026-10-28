/** Copilot threads. Threads belong to the person who started them: people only (see the contract). */
import {
  deleteThread,
  EVE_URL,
  listThreads,
  renameThread,
  startThread,
  threadToken,
} from "../agent/threads";
import { os, requireWorkspace } from "../orpc";

const agent = os.agent.use(requireWorkspace);

export const agentRouter = {
  deleteThread: agent.deleteThread.handler(async ({ context, input }) => ({
    deleted: await deleteThread(context.workspace, input.threadId, EVE_URL),
  })),
  listThreads: agent.listThreads.handler(async ({ context }) => ({
    threads: await listThreads(context.workspace),
  })),
  renameThread: agent.renameThread.handler(async ({ context, input }) => ({
    thread: await renameThread(context.workspace, input),
  })),
  startThread: agent.startThread.handler(({ context, input }) =>
    startThread(context.workspace, input, EVE_URL),
  ),
  token: agent.token.handler(({ context, input }) =>
    threadToken(context.workspace, input.threadId),
  ),
};
