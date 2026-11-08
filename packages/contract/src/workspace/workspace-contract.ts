import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { ReadTarget } from "../access";
import { access } from "../access";
import { sessionBase, workspaceBase } from "../base";
import { describeWorkspaceInput, workspaceDescriptionSchema } from "./describe-schema";
import {
  deleteWorkspaceInput,
  invitationDetailsSchema,
  invitationIdInput,
  inviteInput,
  memberEmailInput,
  pendingInvitationSchema,
  pendingInvitationsSchema,
  updateMemberRoleInput,
  workspaceListSchema,
  workspaceMemberSchema,
  workspaceMembershipSchema,
  workspaceMembersSchema,
  workspaceNameInput,
  workspaceSchema,
  workspaceSummarySchema,
} from "./workspace-schema";

/** Where people act on their own account's workspaces, for the reasons the exclusions give. */
const SIDEBAR_MENU = "People do it from the sidebar's workspace menu.";

/**
 * The team as its pages show it, the viewer's role in it and their workspaces: what every team
 * change invalidates. A change refused because the viewer's standing changed meanwhile (demoted,
 * removed) has the page read them again, so it stops offering what they can't do.
 */
const TEAM_READS = [
  "workspace.get",
  "workspace.members",
  "workspace.invitations",
  "workspace.list",
] as const satisfies readonly ReadTarget[];

/**
 * The workspace and its team. Who may call each procedure is its `access`: the team changes act
 * for the person the call is for (an API key's creator, an app's grantor), with their role now,
 * and name members and invitations by email. The procedures that act outside this workspace (the
 * person's other workspaces, an invitation to one) are for people signed in.
 */
export const workspaceContract = {
  acceptInvitation: sessionBase
    .meta(
      openapi({
        description:
          "Joins the workspace an invitation sent to the signed-in person's address is for, with the role it grants. The answer names the workspace, whose pages are at /<slug>.",
        summary: "Accept an invitation",
      }),
      access({
        callers: "people",
        invalidates: ["workspace.list"],
        irreversible: true,
        kind: "write",
        reason:
          "It joins another workspace, which widens the person's own access: only they decide that, from the invitation's link.",
      }),
    )
    .input(invitationIdInput)
    .output(z.object({ workspace: workspaceMembershipSchema })),

  create: sessionBase
    .meta(
      openapi({
        description:
          "Creates a workspace the signed-in person owns, set up with People, Companies and Deals and a few sample records. The answer names it, with its slug: its pages are at /<slug>.",
        summary: "Create a workspace",
      }),
      access({
        callers: "people",
        invalidates: ["workspace.list"],
        irreversible: true,
        kind: "write",
        reason: `It creates another workspace, which a credential bound to this one could never act in. ${SIDEBAR_MENU}`,
      }),
    )
    .input(workspaceNameInput)
    .output(z.object({ workspace: workspaceMembershipSchema })),

  declineInvitation: sessionBase
    .meta(
      openapi({
        description:
          "Turns down an invitation sent to the signed-in person's address: its link stops working.",
        summary: "Decline an invitation",
      }),
      access({
        callers: "people",
        invalidates: ["workspace.invitation"],
        irreversible: true,
        kind: "write",
        reason:
          "It answers the person's own invitation to another workspace, outside the workspace a credential is bound to. People answer it from the invitation's link.",
      }),
    )
    .input(invitationIdInput)
    .output(z.object({ declined: z.literal(true) })),

  delete: workspaceBase
    .meta(
      openapi({
        description:
          "Deletes the workspace for everyone, with its members, invitations, API keys, views, settings and the records stored in its managed tables (connected databases aren't touched). confirmName must be the workspace's name as workspace_get shows it; otherwise nothing happens. The credential making the call stops working with it.",
        summary: "Delete the workspace",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: TEAM_READS,
        irreversible: true,
        kind: "write",
        leavesWorkspace: true,
        ownerOnly: true,
        scope: "admin",
      }),
    )
    .input(deleteWorkspaceInput)
    .output(z.object({ deleted: z.literal(true) })),

  describe: workspaceBase
    .meta(
      openapi({
        description:
          "Call this first. Describes the workspace as agents use it: every object with its attributes (slug, type, filter, select options, the object a reference points at; hidden ones and ones whose column went missing flagged), its saved views and the data source it lives in; the data sources; the plugin actions you can run; the filter operators each attribute's filter takes, with what relative dates match; and the view types views_create takes. Name objects and attributes by these slugs everywhere. This overview shortens long descriptions, configs and option lists (each attribute names what in truncated): pass object for one object told in full, with all of its attributes. Not the workspace's name or members (workspace_get, workspace_members), nor its activity (records_activity).",
        summary: "Describe the workspace",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        scope: "read",
      }),
    )
    .input(describeWorkspaceInput)
    .output(workspaceDescriptionSchema),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "Returns the workspace: its name, your role and how many objects and data sources it has (not the schema: workspace_describe; not its activity: records_activity).",
        summary: "Get the workspace",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .output(workspaceSummarySchema),

  invitation: sessionBase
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
          "It is what an invite link shows its recipient, usually about another workspace than the one a credential is bound to. This workspace's invitations are listed by workspace_invitations.",
      }),
    )
    .input(invitationIdInput)
    .output(invitationDetailsSchema),

  invitations: workspaceBase
    .meta(
      openapi({
        description:
          "Invitations to the workspace still waiting for an answer, expired ones included (workspace_invite sends one again), each with its link: whoever opens it joins with the invitation's role.",
        summary: "List pending invitations",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        scope: "admin",
      }),
    )
    .output(pendingInvitationsSchema),

  invite: workspaceBase
    .meta(
      openapi({
        description:
          "Invites an address to the workspace as an admin or a member, and emails it the invitation's link (valid 7 days). Inviting an address with a pending invitation sends that one again with the role given (an expired one is replaced by a new link). An address that already belongs to a member is refused. The answer has the invitation's link.",
        summary: "Invite someone",
      }),
      access({
        callers: "agents",
        invalidates: TEAM_READS,
        irreversible: true,
        kind: "write",
        openWorld: true,
        scope: "admin",
      }),
    )
    .input(inviteInput)
    .output(z.object({ invitation: pendingInvitationSchema })),

  leave: workspaceBase
    .meta(
      openapi({
        description:
          "Ends the membership of the person the call acts for, and revokes every API key they made and every app they connected in the workspace, the credential making this call included: it gets this answer, and its next call is refused. The workspace's only owner can't leave.",
        summary: "Leave the workspace",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: TEAM_READS,
        irreversible: true,
        kind: "write",
        leavesWorkspace: true,
        scope: "write",
      }),
    )
    .output(z.object({ left: z.literal(true) })),

  list: sessionBase
    .meta(
      openapi({
        description: "The workspaces the signed-in person belongs to, with their role in each.",
        summary: "List my workspaces",
      }),
      access({
        callers: "people",
        kind: "read",
        reason: `It lists the person's other workspaces, which a credential bound to this one can't act in. ${SIDEBAR_MENU}`,
      }),
    )
    .input(z.object({}))
    .output(workspaceListSchema),

  members: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's members, with what the person the call acts for may do to each (change role, remove) and to themselves (leave).",
        summary: "List members",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", scope: "read" }),
    )
    .output(workspaceMembersSchema),

  removeMember: workspaceBase
    .meta(
      openapi({
        description:
          "Removes a member, by email: they lose access at once, the API keys they made and the apps they connected stop working, and their pending invitations to the workspace are revoked. Only an owner removes an owner; nobody removes themselves (that is workspace_leave).",
        summary: "Remove a member",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        // Their API keys and their apps' grants are revoked with them.
        invalidates: [...TEAM_READS, "apiKeys", "connectedApps"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(memberEmailInput)
    .output(z.object({ removed: z.literal(true) })),

  rename: workspaceBase
    .meta(
      openapi({
        description: "Renames the workspace (one line of at most 60 characters).",
        summary: "Rename the workspace",
      }),
      access({
        callers: "agents",
        idempotent: true,
        invalidates: TEAM_READS,
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(workspaceNameInput)
    .output(z.object({ workspace: workspaceSchema })),

  revokeInvitation: workspaceBase
    .meta(
      openapi({
        description: "Revokes the pending invitation to an address: its link stops working.",
        summary: "Revoke an invitation",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: TEAM_READS,
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(memberEmailInput)
    .output(z.object({ revoked: z.literal(true) })),

  updateMemberRole: workspaceBase
    .meta(
      openapi({
        description:
          "Gives a member, by email, another role. Only an owner gives or takes the owner role, and the only owner can't be demoted; nobody changes their own role.",
        summary: "Change a member's role",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: TEAM_READS,
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(updateMemberRoleInput)
    .output(z.object({ member: workspaceMemberSchema })),
};
