import type { TabCallContext } from "@/orpc/react";
import { expectWorkspaceChange } from "@/orpc/react";

/** The client options the call that moves the session goes with. */
export interface MovingCall {
  context: TabCallContext;
}

/**
 * Runs `change`, the call that moves the session to another workspace (switching, creating,
 * deleting or leaving one, accepting an invitation), after which the page opens /home. Make it
 * with the options `change` is given (`client.workspace.leave({}, moving)`): from the moment it
 * starts until the page is replaced, the page's other calls would be refused as stale, so the tab
 * holds them instead, rather than reloading where it is and saying another tab moved it
 * (`expectWorkspaceChange`). If `change` fails, the held calls go out and the page carries on.
 */
export const changingWorkspace = async <TResult>(
  change: (moving: MovingCall) => Promise<TResult>,
) => {
  const cancel = expectWorkspaceChange();
  try {
    return await change({ context: { movesWorkspace: true } });
  } catch (error) {
    cancel(error instanceof Error ? error : null);
    throw error;
  }
};
