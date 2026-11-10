import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { AI_SETTINGS_LOCATION } from "../ai/ai-schema";
import { workspaceBase } from "../base";
import {
  approvalRefInput,
  approvalSchema,
  listApprovalsInput,
  ranApprovalSchema,
  rejectedApprovalSchema,
} from "./approval-schema";

/**
 * An `irreversible` call by anything but a person signed in is held as an approval; an owner or
 * admin approves it here, and it runs then as the one that asked.
 */
export const approvalContract = {
  approve: workspaceBase
    .meta(
      openapi({
        description:
          "Approves a change an agent asked for and runs it at once, as the agent that asked, with that agent's access now. Owners and admins who could make the change themselves.",
        summary: "Approve a change",
      }),
      access({
        callers: "people",
        invalidates: ["approvals"],
        irreversible: true,
        kind: "write",
        reason: `A person decides what agents may do that can't be undone: owners and admins approve it in ${AI_SETTINGS_LOCATION}.`,
      }),
    )
    .input(approvalRefInput)
    .output(z.object({ approval: ranApprovalSchema })),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "One approval: the change it holds and who asked. status: pending (until expiresAt), approved, rejected or expired. Approved, run.state: running (don't ask again), succeeded (with its answer, for the agent that asked), failed (with why) or unknown (check the change before asking again).",
        summary: "Get an approval",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        scope: "read",
      }),
    )
    .input(approvalRefInput)
    .output(z.object({ approval: approvalSchema })),

  list: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's approvals, newest first (the last 100): irreversible changes agents asked for (deletes, schema changes, credentials, the team, the workspace), each waiting for an owner or admin, approved (with how it went: run.state), rejected or expired. A pending one expires after 24 hours.",
        summary: "List approvals",
      }),
      access({
        callers: "agents",
        idempotent: true,
        kind: "read",
        scope: "read",
      }),
    )
    .input(listApprovalsInput)
    .output(z.object({ approvals: z.array(approvalSchema) })),

  reject: workspaceBase
    .meta(
      openapi({
        description: "Rejects a change an agent asked for: it never runs.",
        summary: "Reject a change",
      }),
      access({
        callers: "people",
        invalidates: ["approvals"],
        kind: "write",
        reason: `A person decides what agents may do that can't be undone: owners and admins reject it in ${AI_SETTINGS_LOCATION}.`,
      }),
    )
    .input(approvalRefInput)
    .output(z.object({ approval: rejectedApprovalSchema })),
};
