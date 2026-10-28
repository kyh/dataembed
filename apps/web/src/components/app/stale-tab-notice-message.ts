import type { WorkspaceMembership } from "@repo/contract/workspace/workspace-schema";
import type { StaleTabNotice, StaleToast } from "@/orpc/stale-tab-guard";

/** A workspace as `workspace.list` lists it. */
type ListedWorkspace = Pick<WorkspaceMembership, "current" | "id" | "name">;

/** What the toast says, and how loudly. */
interface StaleTabNoticeMessage {
  text: string;
  tone: "info" | "warning";
}

const LOST_CHANGE = "Your last change wasn't saved.";

/**
 * What a tab that reloaded because it was out of date (`StaleTabNotice`) tells the person, given
 * the workspaces they belong to now: that they lost access to the one it showed, or that their
 * workspace changed in another tab or window; and whether a change was lost on the way.
 */
export const staleTabNoticeMessage = (
  notice: StaleTabNotice,
  workspaces: readonly ListedWorkspace[],
): StaleTabNoticeMessage => {
  const from = notice.fromWorkspaceName ?? "that workspace";
  const current = workspaces.find((workspace) => workspace.current);
  const now = current?.name ?? "another workspace";
  const lostAccess = !workspaces.some((workspace) => workspace.id === notice.fromWorkspaceId);
  let why = `Your workspace changed to ${now} in another tab or window, so this tab did too.`;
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

/**
 * The persistent toast's second line, for a stale tab that stayed (`StaleToast`): what was lost,
 * and what to do before reloading.
 */
export const staleToastDescription = ({
  lostChange,
  unsaved,
}: Pick<StaleToast, "lostChange" | "unsaved">): string => {
  if (lostChange) {
    return `${LOST_CHANGE} Copy anything you typed, then reload.`;
  }
  return unsaved === "typed"
    ? "Copy what you typed, then reload."
    : "Reload to see the workspace you're in now.";
};
