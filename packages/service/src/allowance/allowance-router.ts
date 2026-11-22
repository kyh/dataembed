import { os, requireWorkspace } from "../orpc";
import { listAllowances, revokeAllowance } from "./allowances";

const inWorkspace = os.allowances.use(requireWorkspace);

export const allowanceRouter = {
  list: inWorkspace.list.handler(({ context }) => listAllowances(context.workspace)),
  revoke: inWorkspace.revoke.handler(({ context, input }) =>
    revokeAllowance(context.workspace, input.allowanceId),
  ),
};
