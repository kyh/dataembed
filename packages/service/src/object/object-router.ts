import { allowVisitors, os, requireWorkspace } from "../orpc.ts";
import { listObjects } from "./object-list.ts";
import { getObject, reorderObjects, setObjectKey, updateObject } from "./objects.ts";
import { getObjectDiagram, getObjectStructure } from "./structure.ts";

const objects = os.objects.use(requireWorkspace);
const opened = os.objects.use(allowVisitors);

export const objectRouter = {
  diagram: objects.diagram.handler(
    async ({ context }) => await getObjectDiagram(context.workspace),
  ),
  get: opened.get.handler(
    async ({ context, input }) => await getObject(context.workspace, input.object),
  ),
  list: opened.list.handler(async ({ context }) => await listObjects(context.workspace)),
  reorder: objects.reorder.handler(
    async ({ context, input }) => await reorderObjects(context.workspace, input),
  ),
  setKey: objects.setKey.handler(
    async ({ context, input }) => await setObjectKey(context.workspace, input),
  ),
  structure: objects.structure.handler(
    async ({ context, input }) => await getObjectStructure(context.workspace, input.object),
  ),
  update: objects.update.handler(
    async ({ context, input }) => await updateObject(context.workspace, input),
  ),
};
