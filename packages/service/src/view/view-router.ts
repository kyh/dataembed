import { deploymentOneShotRuntime } from "../ai/one-shot";
import { askFilter } from "./ask-filter";
import { createView, deleteView, reorderViews, saveViewForEveryone, updateView } from "./views";
import { os, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";

const views = os.views.use(requireWorkspace);

export const viewsRouter = {
  askFilter: views.askFilter.handler(async ({ context, input, signal }) => {
    await takeRateLimit(RATE_LIMITS.aiAssist, context.workspace.userId);

    return await askFilter(await deploymentOneShotRuntime(), context.workspace, input, signal);
  }),
  create: views.create.handler(({ context, input }) => createView(context.workspace, input)),
  delete: views.delete.handler(({ context, input }) => deleteView(context.workspace, input)),
  reorder: views.reorder.handler(({ context, input }) => reorderViews(context.workspace, input)),
  saveForEveryone: views.saveForEveryone.handler(({ context, input }) =>
    saveViewForEveryone(context.workspace, input),
  ),
  update: views.update.handler(({ context, input }) => updateView(context.workspace, input)),
};
