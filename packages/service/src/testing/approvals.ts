/**
 * Test-only: an agent's irreversible calls as the approvals gate holds them, and as they run once
 * approved. Not imported by application code.
 */
import assert from "node:assert/strict";

import { PENDING_APPROVAL, pendingApprovalData } from "@repo/contract/approval/approval-schema";
import { ORPCError } from "@orpc/server";

import type { routerClientFor } from "./router-client";

type Client = ReturnType<typeof routerClientFor>;

/** The approval a call was held as: it fails with PENDING_APPROVAL instead of running. */
export const heldAs = async (pending: Promise<object>) => {
  try {
    await pending;
  } catch (error) {
    if (error instanceof ORPCError && error.code === PENDING_APPROVAL) {
      return pendingApprovalData.parse(error.data).approval;
    }
    throw error;
  }
  return assert.fail("The call ran instead of waiting for approval.");
};

/**
 * A call the gate holds, approved by `approver` (an owner or admin signed in to `workspace`) and
 * run as the one that asked: the approval, which says whether it failed and why.
 */
export const approvedRun = async (
  approver: Client,
  workspace: string,
  pending: Promise<object>,
) => {
  const { id } = await heldAs(pending);
  const { approval } = await approver.approvals.approve({ approval: id, workspace });
  return approval;
};

/**
 * What a call `asker` made answered once `approver` approved it, as `asker` reads it back (only
 * the one that asked does). Fails if it failed.
 */
export const answerOnceApproved = async (
  asker: Client,
  approver: Client,
  workspace: string,
  pending: Promise<object>,
) => {
  const ran = await approvedRun(approver, workspace, pending);
  assert.equal(ran.error, null);
  const { approval } = await asker.approvals.get({ approval: ran.id, workspace });
  return approval.result;
};
