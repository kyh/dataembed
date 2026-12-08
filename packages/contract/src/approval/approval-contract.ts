import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access.ts";
import { AI_SETTINGS_LOCATION } from "../ai/ai-schema.ts";
import { workspaceBase } from "../base.ts";
import {
  approvalRefInput,
  approvalSchema,
  approveInput,
  listApprovalsInput,
  ranApprovalSchema,
  rejectedApprovalSchema,
} from "./approval-schema.ts";

export const AGENT_GRANTS_REASON = `A person decides what agents may do: owners and admins approve or reject held changes and revoke allowances in ${AI_SETTINGS_LOCATION}.`;

/**
 * An `irreversible` call by anything but a person signed in is held as an approval; an owner or
 * admin approves it here, and it runs then as the one that asked. Approved with `always`, that
 * agent's later calls to the tool run at once under an allowance, each recorded as an approval.
 */
export const approvalContract = {
  approve: workspaceBase
    .meta(
      openapi({
        description:
          "Approves a change an agent asked for and runs it at once, as the agent that asked, with that agent's access now; with always, that agent's later calls to the same tool run without asking. Owners and admins who could make the change themselves.",
        summary: "Approve a change",
      }),
      access({
        callers: "people",
        invalidates: ["approvals", "allowances"],
        irreversible: true,
        kind: "write",
        reason: AGENT_GRANTS_REASON,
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
          "The workspace's approvals, those still waiting first, then the newest (at most 100): irreversible changes agents asked for (deletes, SQL that writes, credentials, the team, the workspace), each waiting for an owner or admin, approved or allowed (with how it went: run.state), rejected or expired. A pending one expires after 24 hours. Long inputs and results are shortened (named in truncated): approvals_get reads one whole.",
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
        reason: AGENT_GRANTS_REASON,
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
        reason: AGENT_GRANTS_REASON,
      }),
    )
    .input(approvalRefInput)
    .output(z.object({ approval: rejectedApprovalSchema })),
};
