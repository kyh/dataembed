import { getLayout, listLayoutHistory, restoreLayout, updateLayout } from "../crm/layouts";
import { os, requireWorkspace } from "../orpc";

const layouts = os.layouts.use(requireWorkspace);

export const layoutsRouter = {
  get: layouts.get.handler(({ context, input }) => getLayout(context.workspace, input)),
  history: layouts.history.handler(({ context, input }) =>
    listLayoutHistory(context.workspace, input),
  ),
  restore: layouts.restore.handler(({ context, input }) => restoreLayout(context.workspace, input)),
  update: layouts.update.handler(({ context, input }) => updateLayout(context.workspace, input)),
};
