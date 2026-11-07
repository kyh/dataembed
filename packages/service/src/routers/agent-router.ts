/** Copilot threads. Threads belong to the person who started them: people only (see the contract). */
import type { BundledId } from "@repo/bundled-plugins/manifests";

import {
  deleteThread,
  listThreads,
  renameThread,
  startThread,
  threadToken,
} from "../agent/threads";
import { APP_URL } from "../auth/app-url";
import { forbidden } from "../crm/errors";
import { os, requireWorkspace } from "../orpc";
import { isPluginEnabled } from "../plugins/installation-store";
import type { WorkspaceContext } from "../workspace/workspace-context";

/** The plugin that is the copilot's UI: turning it off closes the copilot for the workspace. */
const COPILOT_PLUGIN: BundledId = "copilot";

export const COPILOT_OFF_MESSAGE = "The copilot is turned off in this workspace.";

/** Whether the workspace has the copilot on (the plugin's own on/off; readiness aside). */
export const copilotIsOn = (organizationId: string) =>
  isPluginEnabled(organizationId, COPILOT_PLUGIN);

/**
 * Refuses a conversation's start or a token while the copilot is off: no work reaches eve then
 * (the eve channel checks again on every request that starts or continues work, for a token
 * minted before it was turned off: `copilot-admission.ts`). Listing, renaming and deleting
 * threads stay open, so a person can still tidy their history; deleting one still retires its eve
 * session.
 */
const requireCopilotOn = async (workspace: WorkspaceContext) => {
  if (!(await copilotIsOn(workspace.organizationId))) {
    throw forbidden(COPILOT_OFF_MESSAGE);
  }
};

const agent = os.agent.use(requireWorkspace);

// The server reaches eve's HTTP channel on the app's own origin: withEve proxies `/eve/v1/*` there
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
  startThread: agent.startThread.handler(async ({ context, input }) => {
    await requireCopilotOn(context.workspace);
    return startThread(context.workspace, input, APP_URL);
  }),
  token: agent.token.handler(async ({ context, input }) => {
    await requireCopilotOn(context.workspace);
    return threadToken(context.workspace, input.threadId);
  }),
};
