import { os, requireWorkspace } from "../orpc";
import { getTableCopy, planTableCopy, startTableCopy } from "./table-copies";

const tableCopies = os.tableCopies.use(requireWorkspace);

export const tableCopyRouter = {
  create: tableCopies.create.handler(
    async ({ context, input }) => await startTableCopy(context.workspace, input),
  ),
  get: tableCopies.get.handler(
    async ({ context, input }) => await getTableCopy(context.workspace, input.tableCopyId),
  ),
  plan: tableCopies.plan.handler(
    async ({ context, input }) => await planTableCopy(context.workspace, input),
  ),
};
