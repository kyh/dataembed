import { agentUnavailableReason } from "../agent/availability.ts";
import { deploymentAgentRuntime } from "../agent/runtime.ts";
import { allowVisitors, os } from "../orpc.ts";
import { followThread } from "./relay.ts";
import {
  deleteThread,
  getThread,
  interruptThread,
  listThreads,
  sendThreadMessage,
  startThread,
} from "./threads.ts";
import {
  requireThreadOwner,
  sendVisitorMessage,
  startVisitorThread,
  threadOwnerOf,
  visitorCopilotOff,
} from "./visitor-threads.ts";

const opened = os.threads.use(allowVisitors);

export const threadRouter = {
  delete: opened.delete.handler(async ({ context, input }) => {
    const owner = await requireThreadOwner(context.workspace, context.headers);

    return { thread: await deleteThread(deploymentAgentRuntime(), owner, input.threadId) };
  }),
  events: opened.events.handler(async ({ context, input, lastEventId, signal }) => {
    const owner = await requireThreadOwner(context.workspace, context.headers);

    return await followThread(deploymentAgentRuntime(), owner, input.threadId, {
      lastEventId,
      signal,
    });
  }),
  get: opened.get.handler(async ({ context, input }) => {
    const owner = await requireThreadOwner(context.workspace, context.headers);

    return { thread: await getThread(owner, input.threadId) };
  }),
  interrupt: opened.interrupt.handler(async ({ context, input }) => {
    const owner = await requireThreadOwner(context.workspace, context.headers);

    return { thread: await interruptThread(deploymentAgentRuntime(), owner, input.threadId) };
  }),
  list: opened.list.handler(async ({ context: { headers, workspace } }) => {
    const owner = await threadOwnerOf(workspace, headers);
    const off = workspace.role === "visitor" ? await visitorCopilotOff(workspace) : null;

    return {
      threads: owner === null ? [] : await listThreads(owner),
      unavailable: agentUnavailableReason() ?? off,
    };
  }),
  sendMessage: opened.sendMessage.handler(
    async ({ context: { headers, resHeaders, workspace }, input }) =>
      workspace.role === "visitor"
        ? await sendVisitorMessage(
            deploymentAgentRuntime(),
            { headers, resHeaders, workspace },
            input,
          )
        : await sendThreadMessage(deploymentAgentRuntime(), workspace, input),
  ),
  start: opened.start.handler(async ({ context: { headers, resHeaders, workspace }, input }) =>
    workspace.role === "visitor"
      ? await startVisitorThread(
          deploymentAgentRuntime(),
          { headers, resHeaders, workspace },
          input,
        )
      : await startThread(deploymentAgentRuntime(), workspace, input),
  ),
};
