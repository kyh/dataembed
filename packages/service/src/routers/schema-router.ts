/** Schema changes in a data source: previewed, then applied. */
import { applySchemaChange, previewSchemaChange } from "../crm/schema-ops";
import { os, requireWorkspace } from "../orpc";

const schema = os.schema.use(requireWorkspace);

export const schemaRouter = {
  apply: schema.apply.handler(({ context, input }) => applySchemaChange(context.workspace, input)),
  preview: schema.preview.handler(({ context, input }) =>
    previewSchemaChange(context.workspace, input),
  ),
};
