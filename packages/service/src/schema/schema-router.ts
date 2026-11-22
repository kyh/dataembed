import { os, requireWorkspace } from "../orpc";
import { applySchemaChange, previewSchemaChange } from "./schema-ops";

const schema = os.schema.use(requireWorkspace);

export const schemaRouter = {
  change: schema.change.handler(({ context, input }) =>
    applySchemaChange(context.workspace, input),
  ),
  preview: schema.preview.handler(({ context, input }) =>
    previewSchemaChange(context.workspace, input),
  ),
};
