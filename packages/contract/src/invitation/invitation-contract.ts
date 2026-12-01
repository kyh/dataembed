import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access.ts";
import { sessionBase, workspaceBase } from "../base.ts";
import { memberRefInput } from "../member/member-schema.ts";
import { MEMBERSHIP_READS } from "../workspace/workspace-contract.ts";
import { workspaceSchema } from "../workspace/workspace-schema.ts";
import {
  createInvitationInput,
  invitationDetailSchema,
  invitationRefInput,
  pendingInvitationsSchema,
  sentInvitationSchema,
} from "./invitation-schema.ts";

export const invitationContract = {
  accept: sessionBase
    .meta(
      openapi({
        description:
          "Joins the workspace an invitation sent to the signed-in person's address is for, with the role it grants. The answer names the workspace, whose pages are at /<slug>.",
        summary: "Accept an invitation",
      }),
      access({
        callers: "people",
        invalidates: ["workspaces.list", "invitations.get"],
        irreversible: true,
        kind: "write",
        reason:
          "It joins another workspace, which widens the person's own access: only they decide that, from the invitation's link.",
      }),
    )
    .input(invitationRefInput)
    .output(z.object({ workspace: workspaceSchema })),

  create: workspaceBase
    .meta(
      openapi({
        description:
          "Invites an address to the workspace as an admin or a member with a link valid 7 days, emailed if the deployment sends email. An open invitation to it is renewed with the role given (an expired one gets a new link); a member's address is refused. The answer has the link and emailDelivery: sent, logged (a dev server's log), off or failed; unless sent, give the link to whoever asked.",
        summary: "Invite someone",
      }),
      access({
        callers: "agents",
        invalidates: MEMBERSHIP_READS,
        irreversible: true,
        kind: "write",
        openWorld: true,
        scope: "admin",
      }),
    )
    .input(createInvitationInput)
    .output(sentInvitationSchema),

  decline: sessionBase
    .meta(
      openapi({
        description:
          "Turns down an invitation sent to the signed-in person's address: its link stops working.",
        summary: "Decline an invitation",
      }),
      access({
        callers: "people",
        invalidates: ["invitations.get"],
        irreversible: true,
        kind: "write",
        reason:
          "It answers the person's own invitation to another workspace, outside the workspace a credential is bound to. People answer it from the invitation's link.",
      }),
    )
    .input(invitationRefInput)
    .output(z.object({ declined: z.literal(true) })),

  get: sessionBase
    .meta(
      openapi({
        description:
          "What an invitation link shows the signed-in person opening it: the workspace, the inviter, the role and whether it was sent to them. Works whichever workspace they are in.",
        summary: "Get an invitation",
      }),
      access({
        callers: "people",
        kind: "read",
        reason:
          "It is what an invite link shows its recipient, usually about another workspace than the one a credential is bound to. This workspace's invitations are listed by invitations_list.",
      }),
    )
    .input(invitationRefInput)
    .output(invitationDetailSchema),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "Invitations to the workspace waiting for an answer: open, with its link (the invited address signs in with it to join with its role), or expired, with none (invitations_create gives that address a new one).",
        summary: "List pending invitations",
      }),
      access({
        callers: "agents",
        kind: "read",
        scope: "admin",
      }),
    )
    .output(pendingInvitationsSchema),

  revoke: workspaceBase
    .meta(
      openapi({
        description:
          "Revokes an address's open or expired invitation: its link stops working. Refused when there is none.",
        summary: "Revoke an invitation",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: MEMBERSHIP_READS,
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(memberRefInput)
    .output(z.object({ revoked: z.literal(true) })),
};
