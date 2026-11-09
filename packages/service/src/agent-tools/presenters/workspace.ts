/** The workspace tools' presenters: invitations with their link. */
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type { SentInvitation } from "@repo/contract/workspace/workspace-schema";
import { invitationLink, inviteInput } from "@repo/contract/workspace/workspace-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import type { Presenters, PresentView } from "./presenter";
import { NO_INPUT, presenter, toJson } from "./presenter";

/** An invitation sent, as agents read it: with its link. */
export const presentSentInvitation = (
  { invitation }: SentInvitation,
  { origin }: PresentView,
): JsonValue => ({
  invitation: toJson({ ...invitation, url: invitationLink(origin, invitation.id) }),
});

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
  "workspace.invite": presenter(inviteInput, async (input, { context, view }) =>
    presentSentInvitation(await call(appRouter.workspace.invite, input, { context }), view),
  ),
} satisfies Presenters;
