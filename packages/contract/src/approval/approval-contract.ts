import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access";
import { AI_SETTINGS_LOCATION } from "../ai/ai-schema";
import { workspaceBase } from "../base";
import {
  allowanceRefInput,
  allowanceSchema,
  approvalRefInput,
  approvalSchema,
  approveInput,
  listApprovalsInput,
  ranApprovalSchema,
  rejectedApprovalSchema,
} from "./approval-schema";

/**
 * An `irreversible` call by anything but a person signed in is held as an approval; an owner or
 * admin approves it here, and it runs then as the one that asked. Approved with `always`, that
 * agent's later calls to the tool run at once under an allowance, each recorded as an approval.
 */
export const approvalContract = {
  allowances: workspaceBase
    .meta(
      openapi({
        description:
          "The tools owners and admins always allow agents, newest first: each names its agent (a thread or job's session, an API key or a connected app), the tool's procedure and who allowed it.",
        summary: "List allowances",
      }),
      access({
        callers: "people",
        kind: "read",
        reason: `A person decides what agents may do without asking: owners and admins see and revoke it in ${AI_SETTINGS_LOCATION}.`,
      }),
    )
    .output(z.object({ allowances: z.array(allowanceSchema) })),

  approve: workspaceBase
    .meta(
      openapi({
        description:
          "Approves a change an agent asked for and runs it at once, as the agent that asked, with that agent's access now; with always, that agent's later calls to the same tool run without asking. Owners and admins who could make the change themselves.",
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
    .input(approveInput)
    .output(z.object({ approval: ranApprovalSchema })),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "One approval: the change it holds and who asked. status: pending (until expiresAt), approved, rejected or expired. Approved, run.state: running (don't ask again), succeeded (with its answer, for the agent that asked), failed (with why) or unknown (check the change before asking again).",
        summary: "Get an approval",
      }),
      access(AGENT_READ),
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
      access(AGENT_READ),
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

  revokeAllowance: workspaceBase
    .meta(
      openapi({
        description:
          "Revokes an allowance: the agent's next call to that tool waits for approval again. Owners and admins.",
        summary: "Revoke an allowance",
      }),
      access({
        callers: "people",
        invalidates: ["approvals.allowances"],
        kind: "write",
        reason: `A person decides what agents may do without asking: owners and admins revoke it in ${AI_SETTINGS_LOCATION}.`,
      }),
    )
    .input(allowanceRefInput)
    .output(z.object({ allowance: allowanceSchema })),
};
