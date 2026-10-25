import {
  createAttribute,
  deleteAttribute,
  reorderAttributes,
  updateAttribute,
} from "../crm/attributes";
import { os, requireWorkspace } from "../orpc";

const write = os.attributes.use(requireWorkspace("schema:write"));

export const attributesRouter = {
  create: write.create.handler(({ context, input }) => createAttribute(context.workspace, input)),
  delete: write.delete.handler(({ context, input }) =>
    deleteAttribute(context.workspace, input.id),
  ),
  reorder: write.reorder.handler(({ context, input }) =>
    reorderAttributes(context.workspace, input.ids),
  ),
  update: write.update.handler(({ context, input }) => updateAttribute(context.workspace, input)),
};
