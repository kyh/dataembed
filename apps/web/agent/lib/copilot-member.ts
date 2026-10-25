/**
 * The eve channel checks membership on every HTTP request, but a turn already running keeps going
 * without new requests. Every model step and tool call re-checks it here, so a person removed
 * from the workspace mid-turn stops the copilot at its next step instead of at the turn's end.
 */
import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";
import { copilotPrincipalIsMember, copilotWorkspace } from "@repo/service/agent-tools/copilot-auth";
import type { WorkspaceContext } from "@repo/service/workspace/workspace-context";

export const NOT_A_MEMBER_MESSAGE = "You're no longer a member of this workspace.";

/** Throws unless the person a copilot workspace acts for still belongs to it. */
export const assertStillMember = async (workspace: WorkspaceContext): Promise<void> => {
  const member =
    workspace.userId !== null &&
    (await copilotPrincipalIsMember({
      attributes: { organizationId: workspace.organizationId },
      principalId: workspace.userId,
    }));
  if (!member) {
    throw new Error(NOT_A_MEMBER_MESSAGE);
  }
};

/**
 * The workspace a copilot call acts in (`copilotWorkspace`), once the caller is confirmed to
 * still belong to it. Throws for an unverified caller and for one who left or was removed.
 */
export const memberWorkspace = async (caller: CopilotCaller | null): Promise<WorkspaceContext> => {
  const workspace = copilotWorkspace(caller);
  await assertStillMember(workspace);
  return workspace;
};
