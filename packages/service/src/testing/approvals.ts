import assert from "node:assert/strict";

import type { Approval, RanApproval } from "@repo/contract/approval/approval-schema";
import { PENDING_APPROVAL, pendingApprovalData } from "@repo/contract/approval/approval-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { ORPCError } from "@orpc/server";

import type { routerClientFor } from "./router-client";

type Client = ReturnType<typeof routerClientFor>;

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

export const approvedRun = async (
  approver: Client,
  workspace: string,
  pending: Promise<object>,
): Promise<RanApproval> => {
  const { id } = await heldAs(pending);
  const { approval } = await approver.approvals.approve({ approval: id, workspace });
  return approval;
};

/** Why an approved change failed. Fails if it ran. */
export const failureOf = ({ run }: RanApproval) =>
  run.state === "failed" ? run.error : assert.fail("The approved change ran instead of failing.");

/** What an approved change answered, as `approval`'s reader may read it. Fails unless it ran. */
export const answerOf = (approval: Approval): JsonValue | undefined => {
  if (approval.status !== "approved" || approval.run.state !== "succeeded") {
    return assert.fail(`The approval hasn't run: ${JSON.stringify(approval)}`);
  }
  return approval.run.result;
};

/** Only the one that asked reads it back. Fails if it failed. */
export const answerOnceApproved = async (
  asker: Client,
  approver: Client,
  workspace: string,
  pending: Promise<object>,
) => {
  const ran = await approvedRun(approver, workspace, pending);
  assert.equal(ran.run.state, "succeeded", ran.run.state === "failed" ? ran.run.error : "");
  const { approval } = await asker.approvals.get({ approval: ran.id, workspace });
  return answerOf(approval);
};
