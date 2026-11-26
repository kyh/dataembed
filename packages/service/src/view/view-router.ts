import { deploymentOneShotRuntime } from "../ai/one-shot";
import { os, requireWorkspace } from "../orpc";
import { RATE_LIMITS, takeRateLimit } from "../rate-limit";
import { askFilter } from "./ask-filter";
import { createView, deleteView, reorderViews, saveViewForEveryone, updateView } from "./views";

const views = os.views.use(requireWorkspace);

export const viewRouter = {
  askFilter: views.askFilter.handler(async ({ context, input, signal }) => {
    await takeRateLimit(RATE_LIMITS.aiAssist, context.workspace.userId);

    return await askFilter(await deploymentOneShotRuntime(), context.workspace, input, signal);
  }),
  create: views.create.handler(
    async ({ context, input }) => await createView(context.workspace, input),
  ),
  delete: views.delete.handler(
    async ({ context, input }) => await deleteView(context.workspace, input),
  ),
  reorder: views.reorder.handler(
    async ({ context, input }) => await reorderViews(context.workspace, input),
  ),
  saveForEveryone: views.saveForEveryone.handler(
    async ({ context, input }) => await saveViewForEveryone(context.workspace, input),
  ),
  update: views.update.handler(
    async ({ context, input }) => await updateView(context.workspace, input),
  ),
};
