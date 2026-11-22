import { os, requireWorkspace } from "../orpc";
import { getTableCopy, planTableCopy, startTableCopy } from "./table-copies";

const tableCopies = os.tableCopies.use(requireWorkspace);

export const tableCopyRouter = {
  create: tableCopies.create.handler(({ context, input }) =>
    startTableCopy(context.workspace, input),
  ),
  get: tableCopies.get.handler(({ context, input }) =>
    getTableCopy(context.workspace, input.tableCopyId),
  ),
  plan: tableCopies.plan.handler(({ context, input }) => planTableCopy(context.workspace, input)),
};
