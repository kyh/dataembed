import { os, requireWorkspace } from "../orpc.ts";
import { deleteField, reorderFields, updateField } from "./fields.ts";

const fields = os.fields.use(requireWorkspace);

export const fieldRouter = {
  delete: fields.delete.handler(
    async ({ context, input }) => await deleteField(context.workspace, input),
  ),
  reorder: fields.reorder.handler(
    async ({ context, input }) => await reorderFields(context.workspace, input),
  ),
  update: fields.update.handler(
    async ({ context, input }) => await updateField(context.workspace, input),
  ),
};
