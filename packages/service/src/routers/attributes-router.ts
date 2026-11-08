import { deleteAttribute, reorderAttributes, updateAttribute } from "../crm/attributes";
import { os, requireWorkspace } from "../orpc";

const attributes = os.attributes.use(requireWorkspace);

export const attributesRouter = {
  delete: attributes.delete.handler(({ context, input }) =>
    deleteAttribute(context.workspace, input),
  ),
  reorder: attributes.reorder.handler(({ context, input }) =>
    reorderAttributes(context.workspace, input),
  ),
  update: attributes.update.handler(({ context, input }) =>
    updateAttribute(context.workspace, input),
  ),
};
