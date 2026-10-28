import type { Session } from "../auth/auth";
import type { SignedInPerson } from "../crm/team";
import {
  acceptInvitation,
  createOwnWorkspace,
  declineInvitation,
  deleteWorkspace,
  getInvitation,
  inviteMember,
  leaveWorkspace,
  listMembers,
  listPendingInvitations,
  listWorkspaces,
  removeMember,
  renameWorkspace,
  revokeInvitation,
  switchWorkspace,
  updateMemberRole,
} from "../crm/team";
import { describeWorkspace } from "../crm/describe";
import { getWorkspaceSummary } from "../crm/workspace";
import { os, requireSession, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import { sessionWorkspace } from "../workspace/resolve-workspace";
import { actingPersonId } from "../workspace/workspace-context";

/** The workspace the call acts in. */
const inWorkspace = os.workspace.use(requireWorkspace);
/** A signed-in person, whichever workspace they are in (an invitation is from another one). */
const signedIn = os.workspace.use(requireSession);

const personOf = ({ session, user }: Session): SignedInPerson => ({
  email: user.email,
  id: user.id,
  name: user.name,
  sessionId: session.id,
});

export const workspaceRouter = {
  acceptInvitation: signedIn.acceptInvitation.handler(({ context, input }) =>
    acceptInvitation(personOf(context.session), input.id),
  ),
  create: signedIn.create.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.workspaceCreate, context.session.user.id);
    return await createOwnWorkspace(personOf(context.session), input.name);
  }),
  declineInvitation: signedIn.declineInvitation.handler(({ context, input }) =>
    declineInvitation(personOf(context.session), input.id),
  ),
  delete: inWorkspace.delete.handler(({ context, input }) =>
    deleteWorkspace(context.workspace, input.confirmName),
  ),
  describe: inWorkspace.describe.handler(({ context, input }) =>
    describeWorkspace(context.workspace, input),
  ),
  get: inWorkspace.get.handler(({ context }) => getWorkspaceSummary(context.workspace)),
  invitation: signedIn.invitation.handler(({ context, input }) =>
    getInvitation(context.session.user, input.id),
  ),
  invitations: inWorkspace.invitations.handler(({ context }) =>
    listPendingInvitations(context.workspace),
  ),
  invite: inWorkspace.invite.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.invite, actingPersonId(context.workspace));
    return await inviteMember(context.workspace, input);
  }),
  leave: inWorkspace.leave.handler(({ context }) => leaveWorkspace(context.workspace)),
  list: signedIn.list.handler(async ({ context }) => {
    const current = await sessionWorkspace(context.session);
    return await listWorkspaces(context.session.user.id, current.organizationId);
  }),
  members: inWorkspace.members.handler(({ context }) => listMembers(context.workspace)),
  removeMember: inWorkspace.removeMember.handler(({ context, input }) =>
    removeMember(context.workspace, input.email),
  ),
  rename: inWorkspace.rename.handler(({ context, input }) =>
    renameWorkspace(context.workspace, input.name),
  ),
  revokeInvitation: inWorkspace.revokeInvitation.handler(({ context, input }) =>
    revokeInvitation(context.workspace, input.email),
  ),
  switch: signedIn.switch.handler(({ context, input }) =>
    switchWorkspace(personOf(context.session), input.id),
  ),
  updateMemberRole: inWorkspace.updateMemberRole.handler(({ context, input }) =>
    updateMemberRole(context.workspace, input),
  ),
};
