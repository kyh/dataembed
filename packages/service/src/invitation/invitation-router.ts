import { os, requireSession, requireWorkspace } from "../orpc.ts";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit.ts";
import {
  acceptInvitation,
  declineInvitation,
  getInvitation,
  inviteMember,
  listPendingInvitations,
  revokeInvitation,
} from "./invitations.ts";

const inWorkspace = os.invitations.use(requireWorkspace);
const signedIn = os.invitations.use(requireSession);

export const invitationRouter = {
  accept: signedIn.accept.handler(
    async ({ context, input }) => await acceptInvitation(context.session.user, input.invitationId),
  ),
  create: inWorkspace.create.handler(async ({ context, input }) => {
    await takeRateLimit(RATE_LIMITS.invite, { person: context.workspace.userId });

    return await inviteMember(context.workspace, input);
  }),
  decline: signedIn.decline.handler(
    async ({ context, input }) => await declineInvitation(context.session.user, input.invitationId),
  ),
  get: signedIn.get.handler(
    async ({ context, input }) => await getInvitation(context.session.user, input.invitationId),
  ),
  list: inWorkspace.list.handler(
    async ({ context }) => await listPendingInvitations(context.workspace),
  ),
  revoke: inWorkspace.revoke.handler(
    async ({ context, input }) => await revokeInvitation(context.workspace, input.email),
  ),
};
