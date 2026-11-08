/** Approvals of irreversible writes agents asked for. */
import { approveApproval, getApproval, listApprovals, rejectApproval } from "../agent/approvals";
import { os, requireWorkspace } from "../orpc";

/** The workspace the call acts in. */
const inWorkspace = os.approvals.use(requireWorkspace);

export const approvalsRouter = {
  approve: inWorkspace.approve.handler(({ context, input }) =>
    approveApproval(context.workspace, input.approval, input.workspace),
  ),
  get: inWorkspace.get.handler(({ context, input }) =>
    getApproval(context.workspace, input.approval),
  ),
  list: inWorkspace.list.handler(({ context, input }) =>
    listApprovals(context.workspace, input.status),
  ),
  reject: inWorkspace.reject.handler(({ context, input }) =>
    rejectApproval(context.workspace, input.approval),
  ),
};
