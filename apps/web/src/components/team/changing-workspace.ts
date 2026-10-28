import type { TabCallContext } from "@/orpc/react";
import { expectWorkspaceChange } from "@/orpc/react";

/** The client options the call that moves the session goes with. */
interface MovingCall {
  context: TabCallContext;
}

/**
 * Opens /home with a full page load: the session acts in another workspace now, and the tab's
 * queries, router cache and workspace header (`TabWorkspace`) all belong to the one it showed.
 */
const openHome = () => {
  window.location.assign("/home");
};

/**
 * Runs `change`, the call that moves the session to another workspace (switching, creating,
 * deleting or leaving one, accepting an invitation), then opens /home. Make it with the options
 * `change` is given (`client.workspace.leave({}, moving)`): from the moment it starts until the
 * page is replaced, the page's other calls would be refused as stale, so the tab holds them
 * instead, rather than reloading where it is and saying another tab moved it
 * (`expectWorkspaceChange`). If `change` fails, the held calls go out and the page carries on.
 */
export const changingWorkspace = async <TResult>(
  change: (moving: MovingCall) => Promise<TResult>,
) => {
  const cancel = expectWorkspaceChange();
  let result: TResult;
  try {
    result = await change({ context: { movesWorkspace: true } });
  } catch (error) {
    cancel(error instanceof Error ? error : null);
    throw error;
  }
  openHome();
  return result;
};

/**
 * Opens /home after the session was moved by something other than this tab's own call (the
 * copilot leaving or deleting the workspace): the tab holds its calls until the page is replaced.
 */
export const openHomeAfterWorkspaceChange = () => {
  expectWorkspaceChange();
  openHome();
};
