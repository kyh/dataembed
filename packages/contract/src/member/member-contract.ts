import { z } from "zod";

import { AGENT_READ, agentWrite } from "../access.ts";
import { workspaceProcedure } from "../base.ts";
import { MEMBERSHIP_READS } from "../workspace/workspace-contract.ts";
import {
  memberRefInput,
  setMemberRoleInput,
  workspaceMemberSchema,
  workspaceMembersSchema,
} from "./member-schema.ts";

export const memberContract = {
  list: workspaceProcedure({
    summary: "List members",
    description:
      "The workspace's members, with what the person the call acts for may do to each (changeRole with the roles they may give, remove) and to themselves (leave), or why not.",
    access: AGENT_READ,
  }).output(workspaceMembersSchema),

  remove: workspaceProcedure({
    summary: "Remove a member",
    description:
      "Removes a member, by email: they lose access at once, the API keys they made and the apps they connected stop working, and their pending invitations to the workspace are revoked. members_list says whom you may remove; nobody removes themselves (workspaces_leave).",
    access: agentWrite("admin", [...MEMBERSHIP_READS, "apiKeys", "connectedApps"], {
      destructive: true,
      idempotent: true,
      irreversible: true,
    }),
  })
    .input(memberRefInput)
    .output(z.object({ removed: z.literal(true) })),

  setRole: workspaceProcedure({
    summary: "Update a member's role",
    description:
      "Gives a member, by email, another role: one members_list lists in their changeRole.",
    access: agentWrite("admin", MEMBERSHIP_READS, {
      destructive: true,
      idempotent: true,
      irreversible: true,
    }),
  })
    .input(setMemberRoleInput)
    .output(z.object({ member: workspaceMemberSchema })),
};
