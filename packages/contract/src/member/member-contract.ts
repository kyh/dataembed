import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access.ts";
import { workspaceBase } from "../base.ts";
import { MEMBERSHIP_READS } from "../workspace/workspace-contract.ts";
import {
  memberRefInput,
  setMemberRoleInput,
  workspaceMemberSchema,
  workspaceMembersSchema,
} from "./member-schema.ts";

export const memberContract = {
  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's members, with what the person the call acts for may do to each (changeRole with the roles they may give, remove) and to themselves (leave), or why not.",
        summary: "List members",
      }),
      access(AGENT_READ),
    )
    .output(workspaceMembersSchema),

  remove: workspaceBase
    .meta(
      openapi({
        description:
          "Removes a member, by email: they lose access at once, the API keys they made and the apps they connected stop working, and their pending invitations to the workspace are revoked. members_list says whom you may remove; nobody removes themselves (workspaces_leave).",
        summary: "Remove a member",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: [...MEMBERSHIP_READS, "apiKeys", "connectedApps"],
        irreversible: true,
        kind: "write",
        scope: "admin",
      }),
    )
    .input(memberRefInput)
    .output(z.object({ removed: z.literal(true) })),

  setRole: workspaceBase
    .meta(
      openapi({
        description:
          "Gives a member, by email, another role: one members_list lists in their changeRole.",
        summary: "Update a member's role",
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
    .input(setMemberRoleInput)
    .output(z.object({ member: workspaceMemberSchema })),
};
