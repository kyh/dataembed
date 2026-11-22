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

const REASON = `A person decides what agents may do: owners and admins approve or reject held changes and revoke allowances in ${AI_SETTINGS_LOCATION}.`;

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
        reason: REASON,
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
        reason: REASON,
      }),
    )
    .input(approveInput)
    .output(z.object({ approval: ranApprovalSchema })),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "One approval: the change it holds and who asked. status: pending (until expiresAt), approved, allowed (ran under an allowance), rejected or expired. Approved or allowed, run.state: running (don't ask again), succeeded (with its answer, for the agent that asked), failed (with why) or unknown (check the change before asking again).",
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
          "The workspace's approvals, those still waiting first, then the newest (at most 100): irreversible changes agents asked for (deletes, schema changes, credentials, the team, the workspace), each waiting for an owner or admin, approved or allowed (with how it went: run.state), rejected or expired. A pending one expires after 24 hours. Long inputs and results are shortened (named in truncated): approvals_get reads one whole.",
        summary: "List approvals",
      }),
      access(AGENT_READ),
    )
    .input(listApprovalsInput)
    .output(z.object({ approvals: z.array(approvalSchema) })),

  pendingCount: workspaceBase
    .meta(
      openapi({
        description:
          "How many approvals are waiting for an owner or admin, as list with status pending counts them, with no cap.",
        summary: "Count waiting approvals",
      }),
      access({
        callers: "people",
        kind: "read",
        reason: REASON,
      }),
    )
    .output(z.object({ count: z.number().int().nonnegative() })),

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
        reason: REASON,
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
        reason: REASON,
      }),
    )
    .input(allowanceRefInput)
    .output(z.object({ allowance: allowanceSchema })),
};
