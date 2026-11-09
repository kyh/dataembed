import { getObject, listObjects, reorderObjects, setObjectKey, updateObject } from "../crm/objects";
import { os, requireWorkspace } from "../orpc";

const objects = os.objects.use(requireWorkspace);

export const objectsRouter = {
  get: objects.get.handler(({ context, input }) => getObject(context.workspace, input.object)),
  list: objects.list.handler(({ context }) => listObjects(context.workspace)),
  reorder: objects.reorder.handler(({ context, input }) =>
    reorderObjects(context.workspace, input),
  ),
  setKey: objects.setKey.handler(({ context, input }) => setObjectKey(context.workspace, input)),
  update: objects.update.handler(({ context, input }) => updateObject(context.workspace, input)),
};
