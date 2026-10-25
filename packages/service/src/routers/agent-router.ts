/** STUB — the copilot thread service replaces these handlers. Threads belong to people. */
import { os, requireWorkspace } from "../orpc";
import { notImplemented } from "./not-implemented";

const person = os.agent.use(requireWorkspace("session"));

export const agentRouter = {
  deleteThread: person.deleteThread.handler(notImplemented),
  listThreads: person.listThreads.handler(notImplemented),
  renameThread: person.renameThread.handler(notImplemented),
  startThread: person.startThread.handler(notImplemented),
  token: person.token.handler(notImplemented),
};
