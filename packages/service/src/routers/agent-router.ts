/** Copilot threads. Threads belong to the person who started them: people only. */
import { resolveEveOrigin } from "../agent/eve-origin";
import {
  deleteThread,
  listThreads,
  renameThread,
  startThread,
  threadToken,
} from "../agent/threads";
import { os, requireWorkspace } from "../orpc";

const person = os.agent.use(requireWorkspace("session"));

export const agentRouter = {
  deleteThread: person.deleteThread.handler(async ({ context, input }) => ({
    deleted: await deleteThread(context.workspace, input.threadId, {
      origin: resolveEveOrigin(context.headers),
    }),
  })),
  listThreads: person.listThreads.handler(async ({ context }) => ({
    threads: await listThreads(context.workspace),
  })),
  renameThread: person.renameThread.handler(async ({ context, input }) => ({
    thread: await renameThread(context.workspace, input),
  })),
  startThread: person.startThread.handler(({ context, input }) =>
    startThread(context.workspace, input, { origin: resolveEveOrigin(context.headers) }),
  ),
  token: person.token.handler(({ context, input }) =>
    threadToken(context.workspace, input.threadId),
  ),
};
