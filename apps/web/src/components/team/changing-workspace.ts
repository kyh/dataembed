import { expectWorkspaceChange } from "@/orpc/react";

/**
 * Runs `change`, a better-auth call that moves the session to another workspace (switching,
 * creating, deleting or leaving one, accepting an invitation), after which the page opens /home.
 * From the moment it starts until the page is replaced, the page's own calls would be refused as
 * stale: the tab holds them instead, rather than reloading where it is and saying another tab
 * moved it (`expectWorkspaceChange`). If `change` fails, the held calls go out and the page
 * carries on.
 */
export const changingWorkspace = async <TResult>(change: () => Promise<TResult>) => {
  const cancel = expectWorkspaceChange();
  try {
    return await change();
  } catch (error) {
    cancel();
    throw error;
  }
};
