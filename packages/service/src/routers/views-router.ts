import { createView, deleteView, updateView } from "../crm/views";
import { os, requireWorkspace } from "../orpc";

const write = os.views.use(requireWorkspace("schema:write"));

export const viewsRouter = {
  create: write.create.handler(({ context, input }) => createView(context.workspace, input)),
  delete: write.delete.handler(({ context, input }) => deleteView(context.workspace, input.id)),
  update: write.update.handler(({ context, input }) => updateView(context.workspace, input)),
};
