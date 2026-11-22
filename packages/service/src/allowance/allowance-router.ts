import { listAllowances, revokeAllowance } from "./allowances";
import { os, requireWorkspace } from "../orpc";

const inWorkspace = os.allowances.use(requireWorkspace);

export const allowanceRouter = {
  list: inWorkspace.list.handler(({ context }) => listAllowances(context.workspace)),
  revoke: inWorkspace.revoke.handler(({ context, input }) =>
    revokeAllowance(context.workspace, input.allowanceId),
  ),
};
