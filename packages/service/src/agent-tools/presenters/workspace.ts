import { invitationLink } from "@repo/contract/workspace/workspace-paths";
import { inviteInput, sentInvitationSchema } from "@repo/contract/workspace/workspace-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import type { Presenters } from "./presenter";
import { NO_INPUT, presenter, answerPresenter, toJson } from "./presenter";

export const workspacePresenters = {
  "workspace.invitations": presenter(NO_INPUT, async (input, { context, view }) => {
    const { invitations } = await call(appRouter.workspace.invitations, input, { context });
    // An expired one's link is dead: inviting the address again sends a new one.
    return {
      invitations: invitations.map((invitation) =>
        invitation.status === "open"
          ? { ...invitation, url: invitationLink(view.origin, invitation.id) }
          : invitation,
      ),
    };
  }),
  "workspace.invite": answerPresenter(
    inviteInput,
    (input, context) => call(appRouter.workspace.invite, input, { context }),
    sentInvitationSchema,
    ({ emailDelivery, invitation }, { origin }) => ({
      emailDelivery,
      invitation: toJson({ ...invitation, url: invitationLink(origin, invitation.id) }),
    }),
  ),
} satisfies Presenters;
