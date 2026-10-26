import { getInvitation, listMembers, listPendingInvitations, listWorkspaces } from "../crm/team";
import { getWorkspaceSummary } from "../crm/workspace";
import { os, requireSession, requireWorkspace } from "../orpc";

const anyPrincipal = os.workspace.use(requireWorkspace("any"));
/** People only: the team and the switcher are theirs, not an API key's. */
const person = os.workspace.use(requireWorkspace("session"));
/** Any signed-in person, whichever workspace they are in (an invitation is from another one). */
const signedIn = os.workspace.use(requireSession);

export const workspaceRouter = {
  get: anyPrincipal.get.handler(({ context }) => getWorkspaceSummary(context.workspace)),
  invitation: signedIn.invitation.handler(({ context, input }) =>
    getInvitation(context.session.user, input.id),
  ),
  invitations: person.invitations.handler(({ context }) =>
    listPendingInvitations(context.workspace),
  ),
  list: person.list.handler(({ context }) => listWorkspaces(context.workspace)),
  members: person.members.handler(({ context }) => listMembers(context.workspace)),
};
