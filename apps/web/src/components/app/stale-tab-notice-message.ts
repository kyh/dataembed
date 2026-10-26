import type { StaleTabNotice } from "@/orpc/stale-tab-guard";

/** A workspace as `workspace.list` lists it. */
interface ListedWorkspace {
  current: boolean;
  id: string;
  name: string;
}

/** What the toast says, and how loudly. */
export interface StaleTabNoticeMessage {
  text: string;
  tone: "info" | "warning";
}

const LOST_CHANGE = "Your last change wasn't saved.";

/**
 * What a tab that reloaded because it was out of date (`StaleTabNotice`) tells the person, given
 * the workspaces they belong to now: that they lost access to the one it showed, or that another
 * tab switched workspaces; and whether a change was lost on the way.
 */
export const staleTabNoticeMessage = (
  notice: StaleTabNotice,
  workspaces: readonly ListedWorkspace[],
): StaleTabNoticeMessage => {
  const from = notice.fromWorkspaceName ?? "that workspace";
  const current = workspaces.find((workspace) => workspace.current);
  const now = current?.name ?? "another workspace";
  const lostAccess = !workspaces.some((workspace) => workspace.id === notice.fromWorkspaceId);
  let why = `Another tab switched to ${now}, so this tab did too.`;
  if (lostAccess) {
    why = `You no longer have access to ${from}. You're now in ${now}.`;
  } else if (current?.id === notice.fromWorkspaceId) {
    why = "This tab was out of date, so it reloaded.";
  }
  return {
    text: notice.lostChange ? `${why} ${LOST_CHANGE}` : why,
    tone: lostAccess || notice.lostChange ? "warning" : "info",
  };
};
