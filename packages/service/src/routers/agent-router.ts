/** Copilot threads. Threads belong to the person who started them: people only (see the contract). */
import {
  deleteThread,
  listThreads,
  renameThread,
  startThread,
  threadToken,
} from "../agent/threads";
import { APP_URL } from "../auth/app-url";
import { os, requireWorkspace } from "../orpc";

const agent = os.agent.use(requireWorkspace);

// The server reaches eve's HTTP channel on the app's own origin: withEve serves `/eve/v1/*` there
// in every topology (next dev, Vercel, next start, and a split host via EVE_NEXT_PRODUCTION_ORIGIN).
export const agentRouter = {
  deleteThread: agent.deleteThread.handler(async ({ context, input }) => ({
    deleted: await deleteThread(context.workspace, input.threadId, APP_URL),
  })),
  listThreads: agent.listThreads.handler(async ({ context }) => ({
    threads: await listThreads(context.workspace),
  })),
  renameThread: agent.renameThread.handler(async ({ context, input }) => ({
    thread: await renameThread(context.workspace, input),
  })),
  startThread: agent.startThread.handler(({ context, input }) =>
    startThread(context.workspace, input, APP_URL),
  ),
  token: agent.token.handler(({ context, input }) =>
    threadToken(context.workspace, input.threadId),
  ),
};
