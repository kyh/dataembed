/**
 * The eve channel checks membership on every HTTP request, but a turn already running keeps going
 * without new requests. Every model step and tool call re-checks it here, so a person removed
 * from the workspace (or banned) mid-turn stops the copilot at its next step instead of at the
 * turn's end. Errors thrown here reach the model and the tool-step UI, so they carry only these
 * messages; a check that fails for another reason (the database) is logged server-side.
 */
import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";
import { copilotPrincipalIsMember, copilotWorkspace } from "@repo/service/agent-tools/copilot-auth";
import type { WorkspaceContext } from "@repo/service/workspace/workspace-context";

export const NOT_A_MEMBER_MESSAGE = "You no longer have access to this workspace.";
export const ACCESS_CHECK_FAILED_MESSAGE = "The copilot couldn't check your access. Try again.";

/** Whether the person still belongs to the workspace, unbanned; "unknown" when the check failed. */
const standingOf = async (workspace: WorkspaceContext): Promise<boolean | "unknown"> => {
  if (workspace.userId === null) {
    return false;
  }
  try {
    return await copilotPrincipalIsMember({
      attributes: { organizationId: workspace.organizationId },
      principalId: workspace.userId,
    });
  } catch (error) {
    console.error("[copilot] membership check failed", error);
    return "unknown";
  }
};

/**
 * Throws unless the person a copilot workspace acts for still belongs to it, unbanned
 * (`NOT_A_MEMBER_MESSAGE`), or when that can't be checked (`ACCESS_CHECK_FAILED_MESSAGE`; the
 * cause is logged, never attached, since it holds the failed query).
 */
export const assertStillMember = async (workspace: WorkspaceContext): Promise<void> => {
  const standing = await standingOf(workspace);
  if (standing === "unknown") {
    throw new Error(ACCESS_CHECK_FAILED_MESSAGE);
  }
  if (!standing) {
    throw new Error(NOT_A_MEMBER_MESSAGE);
  }
};

/**
 * The workspace a copilot call acts in (`copilotWorkspace`), once the caller is confirmed to
 * still belong to it. Throws for an unverified caller, for one who left, was removed or banned,
 * and when the check fails; every message is safe to show.
 */
export const memberWorkspace = async (caller: CopilotCaller | null): Promise<WorkspaceContext> => {
  const workspace = copilotWorkspace(caller);
  await assertStillMember(workspace);
  return workspace;
};
