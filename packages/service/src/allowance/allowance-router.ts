import { os, requireWorkspace } from "../orpc";
import { listAllowances, revokeAllowance } from "./allowances";

const inWorkspace = os.allowances.use(requireWorkspace);

export const allowanceRouter = {
  list: inWorkspace.list.handler(async ({ context }) => await listAllowances(context.workspace)),
  revoke: inWorkspace.revoke.handler(
    async ({ context, input }) => await revokeAllowance(context.workspace, input.allowanceId),
  ),
};
