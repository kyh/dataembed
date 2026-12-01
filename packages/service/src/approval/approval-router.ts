import { os, requireWorkspace } from "../orpc.ts";
import {
  approveApproval,
  countPendingApprovals,
  getApproval,
  listApprovals,
  rejectApproval,
} from "./approvals.ts";

const inWorkspace = os.approvals.use(requireWorkspace);

export const approvalRouter = {
  approve: inWorkspace.approve.handler(
    async ({ context, input }) => await approveApproval(context.workspace, input),
  ),
  get: inWorkspace.get.handler(
    async ({ context, input }) => await getApproval(context.workspace, input.approvalId),
  ),
  list: inWorkspace.list.handler(
    async ({ context, input }) => await listApprovals(context.workspace, input.status),
  ),
  pendingCount: inWorkspace.pendingCount.handler(
    async ({ context }) => await countPendingApprovals(context.workspace),
  ),
  reject: inWorkspace.reject.handler(
    async ({ context, input }) => await rejectApproval(context.workspace, input.approvalId),
  ),
};
