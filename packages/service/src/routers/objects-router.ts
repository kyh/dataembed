import {
  createObject,
  deleteObject,
  getObject,
  listObjects,
  reorderObjects,
  updateObject,
} from "../crm/objects";
import { os, requireWorkspace } from "../orpc";

const read = os.objects.use(requireWorkspace("schema:read"));
const write = os.objects.use(requireWorkspace("schema:write"));

export const objectsRouter = {
  create: write.create.handler(({ context, input }) => createObject(context.workspace, input)),
  delete: write.delete.handler(({ context, input }) => deleteObject(context.workspace, input.id)),
  get: read.get.handler(({ context, input }) => getObject(context.workspace, input.object)),
  list: read.list.handler(({ context }) => listObjects(context.workspace)),
  reorder: write.reorder.handler(({ context, input }) =>
    reorderObjects(context.workspace, input.ids),
  ),
  update: write.update.handler(({ context, input }) => updateObject(context.workspace, input)),
};
