import type { Approval } from "@repo/contract/approval/approval-schema";
import { approvalRefInput, listApprovalsInput } from "@repo/contract/approval/approval-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { call } from "@orpc/server";

import { appRouter } from "../../root-router";
import type { Presenters } from "./presenter";
import { presenter, toJson } from "./presenter";

const presentApproval = (approval: Approval): JsonValue => {
  if (approval.status === "pending") {
    // Leaves out what the reader may decide: people decide, never a credential.
    const { decide: _decide, ...waiting } = approval;
    return toJson(waiting);
  }
  return toJson(approval);
};

export const approvalPresenters = {
  "approvals.get": presenter(approvalRefInput, async (input, { context }) => {
    const { approval } = await call(appRouter.approvals.get, input, { context });
    return { approval: presentApproval(approval) };
  }),
  "approvals.list": presenter(listApprovalsInput, async (input, { context }) => {
    const { approvals } = await call(appRouter.approvals.list, input, { context });
    return { approvals: approvals.map(presentApproval) };
  }),
} satisfies Presenters;
