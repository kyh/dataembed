import { os, requireWorkspace } from "../orpc";
import {
  approveApproval,
  countPendingApprovals,
  getApproval,
  listApprovals,
  rejectApproval,
} from "./approvals";

const inWorkspace = os.approvals.use(requireWorkspace);

export const approvalRouter = {
  approve: inWorkspace.approve.handler(({ context, input }) =>
    approveApproval(context.workspace, input),
  ),
  get: inWorkspace.get.handler(({ context, input }) =>
    getApproval(context.workspace, input.approvalId),
  ),
  list: inWorkspace.list.handler(({ context, input }) =>
    listApprovals(context.workspace, input.status),
  ),
  pendingCount: inWorkspace.pendingCount.handler(({ context }) =>
    countPendingApprovals(context.workspace),
  ),
  reject: inWorkspace.reject.handler(({ context, input }) =>
    rejectApproval(context.workspace, input.approvalId),
  ),
};
