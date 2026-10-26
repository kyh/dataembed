import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { protectedBase } from "../base";
import type { RecordEventKind } from "../record/record-schema";
import type {
  InvitationDetails,
  PendingInvitations,
  WorkspaceList,
  WorkspaceMembers,
} from "./workspace-schema";
import { invitationIdInput } from "./workspace-schema";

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

export type WorkspaceRole = "owner" | "admin" | "member" | "api_key";

export interface Workspace {
  id: string;
  name: string;
  /** The caller's role in the workspace, or `api_key` for API-key callers. */
  role: WorkspaceRole;
  slug: string;
}

export interface WorkspaceSummary {
  /** Recent record activity across the workspace, newest first. */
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

/**
 * Workspace reads. Team changes (inviting, accepting, changing roles, removing, leaving, creating
 * and deleting workspaces) go through better-auth's organization endpoints.
 */
export const workspaceContract = {
  get: protectedBase
    .meta(
      openapi({
        description:
          "Returns the active workspace. The first call bootstraps it: a managed data source with People, Companies and Deals.",
        summary: "Get the workspace",
      }),
    )
    .output(type<WorkspaceSummary>()),

  invitation: protectedBase
    .meta(
      openapi({
        description:
          "What an invitation link shows the signed-in person opening it: the workspace, the inviter, the role and whether it was sent to them. Works whichever workspace they are in.",
        summary: "Get an invitation",
      }),
    )
    .input(invitationIdInput)
    .output(type<InvitationDetails>()),

  invitations: protectedBase
    .meta(
      openapi({
        description:
          "Invitations to the active workspace still waiting for an answer, expired ones included (they can be sent again). Owners and admins only.",
        summary: "List pending invitations",
      }),
    )
    .output(type<PendingInvitations>()),

  list: protectedBase
    .meta(
      openapi({
        description: "The workspaces the signed-in person belongs to, with their role in each.",
        summary: "List my workspaces",
      }),
    )
    .output(type<WorkspaceList>()),

  members: protectedBase
    .meta(
      openapi({
        description:
          "The active workspace's members, with what the signed-in person may do to each (change role, remove) and to themselves (leave).",
        summary: "List members",
      }),
    )
    .output(type<WorkspaceMembers>()),
};
