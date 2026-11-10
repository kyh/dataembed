import type { JsonValue } from "@repo/contract/crm/value-schema";
import { invitationLink } from "@repo/contract/workspace/workspace-paths";
import type { SentInvitation } from "@repo/contract/workspace/workspace-schema";
import { inviteInput } from "@repo/contract/workspace/workspace-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import type { Presenters, PresentView } from "./presenter";
import { NO_INPUT, presenter, toJson } from "./presenter";

export const presentSentInvitation = (
  { emailDelivery, invitation }: SentInvitation,
  { origin }: PresentView,
): JsonValue => ({
  emailDelivery,
  invitation: toJson({ ...invitation, url: invitationLink(origin, invitation.id) }),
});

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
  "workspace.invite": presenter(inviteInput, async (input, { context, view }) =>
    presentSentInvitation(await call(appRouter.workspace.invite, input, { context }), view),
  ),
} satisfies Presenters;
