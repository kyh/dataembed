import { os, requireWorkspace } from "../orpc.ts";
import { listObjects } from "./object-list.ts";
import { getObject, reorderObjects, setObjectKey, updateObject } from "./objects.ts";
import { getObjectDiagram, getObjectStructure } from "./structure.ts";

const objects = os.objects.use(requireWorkspace);

export const objectRouter = {
  diagram: objects.diagram.handler(
    async ({ context }) => await getObjectDiagram(context.workspace),
  ),
  get: objects.get.handler(
    async ({ context, input }) => await getObject(context.workspace, input.object),
  ),
  list: objects.list.handler(async ({ context }) => await listObjects(context.workspace)),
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
