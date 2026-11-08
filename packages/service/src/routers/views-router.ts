import {
  createView,
  deleteView,
  reorderViews,
  saveViewForEveryone,
  updateView,
} from "../crm/views";
import { os, requireWorkspace } from "../orpc";

const views = os.views.use(requireWorkspace);

export const viewsRouter = {
  create: views.create.handler(({ context, input }) => createView(context.workspace, input)),
  delete: views.delete.handler(({ context, input }) => deleteView(context.workspace, input)),
  reorder: views.reorder.handler(({ context, input }) => reorderViews(context.workspace, input)),
  saveForEveryone: views.saveForEveryone.handler(({ context, input }) =>
    saveViewForEveryone(context.workspace, input),
  ),
  update: views.update.handler(({ context, input }) => updateView(context.workspace, input)),
};
