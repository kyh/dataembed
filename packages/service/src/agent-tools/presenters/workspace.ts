/** The workspace tools' presenters: invitations with their link. */
import { invitationLink, inviteInput } from "@repo/contract/workspace/workspace-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import type { Presenters } from "./presenter";
import { NO_INPUT, presenter } from "./presenter";

export const workspacePresenters = {
  "workspace.invitations": presenter(NO_INPUT, async (input, { context, view }) => {
    const { invitations } = await call(appRouter.workspace.invitations, input, { context });
    return {
      invitations: invitations.map((invitation) => ({
        ...invitation,
        url: invitationLink(view.origin, invitation.id),
      })),
    };
  }),
  "workspace.invite": presenter(inviteInput, async (input, { context, view }) => {
    const { invitation } = await call(appRouter.workspace.invite, input, { context });
    return { invitation: { ...invitation, url: invitationLink(view.origin, invitation.id) } };
  }),
} satisfies Presenters;
