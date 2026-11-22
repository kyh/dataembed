import { applySchemaAlter, previewSchemaAlter } from "./schema-alter";
import { applySchemaChange, previewSchemaChange } from "./schema-ops";
import { os, requireWorkspace } from "../orpc";

const schema = os.schema.use(requireWorkspace);

export const schemaRouter = {
  alter: schema.alter.handler(({ context, input }) => applySchemaAlter(context.workspace, input)),
  change: schema.change.handler(({ context, input }) =>
    applySchemaChange(context.workspace, input),
  ),
  preview: schema.preview.handler(({ context, input }) =>
    previewSchemaChange(context.workspace, input),
  ),
  previewAlter: schema.previewAlter.handler(({ context, input }) =>
    previewSchemaAlter(context.workspace, input),
  ),
};
