import {
  getObject,
  listObjects,
  listSourceTables,
  reorderObjects,
  setObjectKey,
  updateObject,
} from "./objects";
import { getObjectDiagram, getObjectStructure } from "./structure";
import { os, requireWorkspace } from "../orpc";

const objects = os.objects.use(requireWorkspace);

export const objectsRouter = {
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
  tables: objects.tables.handler(({ context, input }) =>
    listSourceTables(context.workspace, input.dataSource),
  ),
  update: objects.update.handler(({ context, input }) => updateObject(context.workspace, input)),
};
