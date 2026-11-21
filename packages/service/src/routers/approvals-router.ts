import { listAllowances, revokeAllowance } from "../agent/approval-allowances";
import {
  approveApproval,
  countPendingApprovals,
  getApproval,
  listApprovals,
  rejectApproval,
} from "../agent/approvals";
import { os, requireWorkspace } from "../orpc";

const inWorkspace = os.approvals.use(requireWorkspace);

export const approvalsRouter = {
  allowances: inWorkspace.allowances.handler(({ context }) => listAllowances(context.workspace)),
  approve: inWorkspace.approve.handler(({ context, input }) =>
    approveApproval(context.workspace, input),
  ),
  get: inWorkspace.get.handler(({ context, input }) =>
    getApproval(context.workspace, input.approval),
  ),
  list: inWorkspace.list.handler(({ context, input }) =>
    listApprovals(context.workspace, input.status),
  ),
  pendingCount: inWorkspace.pendingCount.handler(({ context }) =>
    countPendingApprovals(context.workspace),
  ),
  reject: inWorkspace.reject.handler(({ context, input }) =>
    rejectApproval(context.workspace, input.approval),
  ),
  revokeAllowance: inWorkspace.revokeAllowance.handler(({ context, input }) =>
    revokeAllowance(context.workspace, input.allowance),
  ),
};
