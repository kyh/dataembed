import { os, requireWorkspace } from "../orpc";
import { getObject, listObjects, reorderObjects, setObjectKey, updateObject } from "./objects";
import { getObjectDiagram, getObjectStructure } from "./structure";

const objects = os.objects.use(requireWorkspace);

export const objectRouter = {
  diagram: objects.diagram.handler(({ context }) => getObjectDiagram(context.workspace)),
  get: objects.get.handler(({ context, input }) => getObject(context.workspace, input.object)),
  list: objects.list.handler(({ context }) => listObjects(context.workspace)),
  reorder: objects.reorder.handler(({ context, input }) =>
    reorderObjects(context.workspace, input),
  ),
  setKey: objects.setKey.handler(({ context, input }) => setObjectKey(context.workspace, input)),
  structure: objects.structure.handler(({ context, input }) =>
    getObjectStructure(context.workspace, input.object),
  ),
  update: objects.update.handler(({ context, input }) => updateObject(context.workspace, input)),
};
