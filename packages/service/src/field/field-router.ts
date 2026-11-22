import { os, requireWorkspace } from "../orpc";
import { deleteField, reorderFields, updateField } from "./fields";

const fields = os.fields.use(requireWorkspace);

export const fieldRouter = {
  delete: fields.delete.handler(({ context, input }) => deleteField(context.workspace, input)),
  reorder: fields.reorder.handler(({ context, input }) => reorderFields(context.workspace, input)),
  update: fields.update.handler(({ context, input }) => updateField(context.workspace, input)),
};
