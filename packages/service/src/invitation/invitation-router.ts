import {
  acceptInvitation,
  declineInvitation,
  getInvitation,
  inviteMember,
  listPendingInvitations,
  revokeInvitation,
} from "../workspace/team";
import { os, requireSession, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";

const inWorkspace = os.invitations.use(requireWorkspace);
const signedIn = os.invitations.use(requireSession);

export const invitationRouter = {
  accept: signedIn.accept.handler(({ context, input }) =>
    acceptInvitation(context.session.user, input.invitationId),
  ),
  create: inWorkspace.create.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.invite, context.workspace.userId);

    return await inviteMember(context.workspace, input);
  }),
  decline: signedIn.decline.handler(({ context, input }) =>
    declineInvitation(context.session.user, input.invitationId),
  ),
  get: signedIn.get.handler(({ context, input }) =>
    getInvitation(context.session.user, input.invitationId),
  ),
  list: inWorkspace.list.handler(({ context }) => listPendingInvitations(context.workspace)),
  revoke: inWorkspace.revoke.handler(({ context, input }) =>
    revokeInvitation(context.workspace, input.email),
  ),
};
