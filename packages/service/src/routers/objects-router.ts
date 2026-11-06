import {
  createObject,
  deleteObject,
  getObject,
  listObjects,
  reorderObjects,
  updateObject,
} from "../crm/objects";
import { os, requireWorkspace } from "../orpc";

const objects = os.objects.use(requireWorkspace);

export const objectsRouter = {
  create: objects.create.handler(({ context, input }) => createObject(context.workspace, input)),
  delete: objects.delete.handler(({ context, input }) =>
    deleteObject(context.workspace, input.object),
  ),
  get: objects.get.handler(({ context, input }) => getObject(context.workspace, input.object)),
  list: objects.list.handler(({ context }) => listObjects(context.workspace)),
  reorder: objects.reorder.handler(({ context, input }) =>
    reorderObjects(context.workspace, input),
  ),
  update: objects.update.handler(({ context, input }) => updateObject(context.workspace, input)),
};
