import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access } from "../access";
import { AI_SETTINGS_LOCATION } from "../ai/ai-schema";
import { workspaceBase } from "../base";
import { approvalRefInput, approvalSchema, listApprovalsInput } from "./approval-schema";

/**
 * Irreversible writes agents asked for (`./approval-schema`). Any principal but a person signed in
 * (an API key, a connected app, the copilot) that calls an `irreversible` procedure gets an
 * approval instead of a run; an owner or admin approves it here, and it runs then as the one that
 * asked.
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
    .output(z.object({ approval: approvalSchema })),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "One approval: the change it holds, who asked, and whether a person approved it (and what it answered then, for the agent that asked), rejected it, or let it expire.",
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
          "The workspace's approvals, newest first (the last 100): irreversible changes agents asked for (deletes, schema changes, credentials, the team, the workspace), each waiting for an owner or admin, approved, rejected or expired. A pending one expires after 24 hours.",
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
    .output(z.object({ approval: approvalSchema })),
};
