import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { protectedBase } from "../base";
import type { RecordEventKind } from "../record/record-schema";
import type { WorkspaceDescription } from "./describe-schema";
import { describeWorkspaceInput } from "./describe-schema";
import type {
  InvitationDetails,
  MemberRole,
  PendingInvitation,
  PendingInvitations,
  WorkspaceList,
  WorkspaceMember,
  WorkspaceMembers,
  WorkspaceMembership,
} from "./workspace-schema";
import {
  createWorkspaceInput,
  deleteWorkspaceInput,
  invitationIdInput,
  inviteInput,
  memberEmailInput,
  renameWorkspaceInput,
  switchWorkspaceInput,
  updateMemberRoleInput,
} from "./workspace-schema";

/**
 * Request header the browser sends with the organization id its page was rendered for. A session
 * whose workspace has since changed (the person was removed from that one) gets CONFLICT instead
 * of acting in another workspace; API keys and requests without it are unaffected.
 */
export const WORKSPACE_HEADER = "x-dataembed-workspace";

/**
 * `data.reason` of that CONFLICT (`{ reason: STALE_WORKSPACE_REASON }`), which tells it apart from
 * other CONFLICTs (a taken slug or name, a unique violation): the tab is out of date, and a reload
 * shows the workspace the session acts in now.
 */
export const STALE_WORKSPACE_REASON = "stale-workspace" as const;

export interface Workspace {
  id: string;
  name: string;
  /** The role of the person the call acts for (an API key's creator or an app's grantor, now). */
  role: MemberRole;
  slug: string;
}

export interface WorkspaceSummary {
  /** Recent record activity across the workspace, newest first; empty without `records:read`. */
  activity: {
    actorName: string;
    createdAt: string;
    kind: RecordEventKind;
    objectId: string;
    objectLabel: string;
    recordId: string;
  }[];
  dataSourceCount: number;
  objectCount: number;
  workspace: Workspace;
}

/** Where people act on their own account's workspaces, for the reasons the exclusions give. */
const SIDEBAR_MENU = "People do it from the sidebar's workspace menu.";

/**
 * The workspace and its team. Who may call each procedure is its `access`: the team changes act
 * for the person the call is for (an API key's creator, an app's grantor), with their role now,
 * and name members and invitations by email. The procedures that act outside this workspace (the
 * person's other workspaces, an invitation to one) are for people signed in.
 */
export const workspaceContract = {
  acceptInvitation: protectedBase
    .meta(
      openapi({
        description:
          "Joins the workspace an invitation sent to the signed-in person's address is for, with the role it grants, and makes it the session's workspace.",
        summary: "Accept an invitation",
      }),
      access({
        callers: "people",
        kind: "write",
        reason:
          "It joins another workspace, which widens the person's own access: only they decide that, from the invitation's link.",
        role: "member",
        scope: null,
        workspace: false,
      }),
    )
    .input(invitationIdInput)
    .output(type<{ workspace: WorkspaceMembership }>()),

  create: protectedBase
    .meta(
      openapi({
        description:
          "Creates a workspace the signed-in person owns and makes it the session's workspace. Its first workspace.get sets up People, Companies and Deals.",
        summary: "Create a workspace",
      }),
      access({
        callers: "people",
        kind: "write",
        reason: `It creates another workspace, which a credential bound to this one could never act in. ${SIDEBAR_MENU}`,
        role: "member",
        scope: null,
        workspace: false,
      }),
    )
    .input(createWorkspaceInput)
    .output(type<{ workspace: WorkspaceMembership }>()),

  declineInvitation: protectedBase
    .meta(
      openapi({
        description:
          "Turns down an invitation sent to the signed-in person's address: its link stops working.",
        summary: "Decline an invitation",
      }),
      access({
        callers: "people",
        kind: "write",
        reason:
          "It answers the person's own invitation to another workspace, outside the workspace a credential is bound to. People answer it from the invitation's link.",
        role: "member",
        scope: null,
        workspace: false,
      }),
    )
    .input(invitationIdInput)
    .output(type<{ declined: true }>()),

  delete: protectedBase
    .meta(
      openapi({
        description:
          "Deletes the workspace for everyone, with its members, invitations, API keys, views, settings and the records stored in its managed tables (connected databases aren't touched). confirmName must be the workspace's name as workspace_get shows it; otherwise nothing happens. The credential making the call stops working with it.",
        summary: "Delete the workspace",
      }),
      access({
        callers: "agents",
        destructive: true,
        kind: "write",
        role: "owner",
        scope: "workspace:delete",
      }),
    )
    .input(deleteWorkspaceInput)
    .output(type<{ deleted: true }>()),

  describe: protectedBase
    .meta(
      openapi({
        description:
          "Call this first. Describes the workspace as agents use it: every object with its attributes (slug, type, filter, select options, the object a reference points at; hidden ones and ones whose column went missing flagged), its saved views and the data source it lives in; the data sources; the plugin actions you can run; and the filter operators each attribute's filter takes, with what relative dates match. Name objects and attributes by these slugs everywhere. This overview shortens long descriptions, configs and option lists (each attribute names what in truncated): pass object for one object told in full, with all of its attributes. Not the workspace's name, members or activity: that is workspace_get.",
        summary: "Describe the workspace",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        role: "member",
        scope: "schema:read",
      }),
    )
    .input(describeWorkspaceInput)
    .output(type<WorkspaceDescription>()),

  get: protectedBase
    .meta(
      openapi({
        description:
          "Returns the workspace: its name, your role, how many objects and data sources it has, and recent record activity (not the schema). The first call bootstraps it: a managed data source with People, Companies and Deals.",
        summary: "Get the workspace",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", role: "member", scope: null }),
    )
    .input(z.object({}))
    .output(type<WorkspaceSummary>()),

  invitation: protectedBase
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
        role: "member",
        scope: null,
        workspace: false,
      }),
    )
    .input(invitationIdInput)
    .output(type<InvitationDetails>()),

  invitations: protectedBase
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
        role: "admin",
        scope: "team:manage",
      }),
    )
    .input(z.object({}))
    .output(type<PendingInvitations>()),

  invite: protectedBase
    .meta(
      openapi({
        description:
          "Invites an address to the workspace as an admin or a member, and emails it the invitation's link (valid 7 days). Inviting an address with a pending invitation sends that one again with the role given (an expired one is replaced by a new link). An address that already belongs to a member is refused. The answer has the invitation's link.",
        summary: "Invite someone",
      }),
      access({
        callers: "agents",
        kind: "write",
        openWorld: true,
        role: "admin",
        scope: "team:manage",
      }),
    )
    .input(inviteInput)
    .output(type<{ invitation: PendingInvitation }>()),

  leave: protectedBase
    .meta(
      openapi({
        description:
          "Ends the membership of the person the call acts for, and revokes every API key they made and every app they connected in the workspace, the credential making this call included: it gets this answer, and its next call is refused. The workspace's only owner can't leave.",
        summary: "Leave the workspace",
      }),
      access({
        callers: "agents",
        destructive: true,
        kind: "write",
        role: "member",
        scope: "team:manage",
      }),
    )
    .input(z.object({}))
    .output(type<{ left: true }>()),

  list: protectedBase
    .meta(
      openapi({
        description: "The workspaces the signed-in person belongs to, with their role in each.",
        summary: "List my workspaces",
      }),
      access({
        callers: "people",
        kind: "read",
        reason: `It lists the person's other workspaces, which a credential bound to this one can't act in. ${SIDEBAR_MENU}`,
        role: "member",
        scope: null,
        workspace: false,
      }),
    )
    .input(z.object({}))
    .output(type<WorkspaceList>()),

  members: protectedBase
    .meta(
      openapi({
        description:
          "The workspace's members, with what the person the call acts for may do to each (change role, remove) and to themselves (leave).",
        summary: "List members",
      }),
      access({ callers: "agents", idempotent: true, kind: "read", role: "member", scope: null }),
    )
    .input(z.object({}))
    .output(type<WorkspaceMembers>()),

  removeMember: protectedBase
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
        kind: "write",
        role: "admin",
        scope: "team:manage",
      }),
    )
    .input(memberEmailInput)
    .output(type<{ removed: true }>()),

  rename: protectedBase
    .meta(
      openapi({
        description: "Renames the workspace (one line of at most 60 characters).",
        summary: "Rename the workspace",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "write",
        role: "admin",
        scope: "settings:manage",
      }),
    )
    .input(renameWorkspaceInput)
    .output(type<{ workspace: Workspace }>()),

  revokeInvitation: protectedBase
    .meta(
      openapi({
        description: "Revokes the pending invitation to an address: its link stops working.",
        summary: "Revoke an invitation",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        kind: "write",
        role: "admin",
        scope: "team:manage",
      }),
    )
    .input(memberEmailInput)
    .output(type<{ revoked: true }>()),

  switch: protectedBase
    .meta(
      openapi({
        description:
          "Makes another of the signed-in person's workspaces the one their session acts in.",
        summary: "Switch workspace",
      }),
      access({
        callers: "people",
        kind: "write",
        reason: `It switches the browser's workspace; a credential's workspace is fixed. ${SIDEBAR_MENU}`,
        role: "member",
        scope: null,
        workspace: false,
      }),
    )
    .input(switchWorkspaceInput)
    .output(type<{ workspace: WorkspaceMembership }>()),

  updateMemberRole: protectedBase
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
        kind: "write",
        role: "admin",
        scope: "team:manage",
      }),
    )
    .input(updateMemberRoleInput)
    .output(type<{ member: WorkspaceMember }>()),
};
