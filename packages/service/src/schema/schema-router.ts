import { os, requireWorkspace } from "../orpc.ts";
import { applySchemaAlter, previewSchemaAlter } from "./schema-alter.ts";
import { applySchemaChange, previewSchemaChange } from "./schema-ops.ts";

const schema = os.schema.use(requireWorkspace);

export const schemaRouter = {
  alter: schema.alter.handler(
    async ({ context, input }) => await applySchemaAlter(context.workspace, input),
  ),
  change: schema.change.handler(
    async ({ context, input }) => await applySchemaChange(context.workspace, input),
  ),
  preview: schema.preview.handler(
    async ({ context, input }) => await previewSchemaChange(context.workspace, input),
  ),
  previewAlter: schema.previewAlter.handler(
    async ({ context, input }) => await previewSchemaAlter(context.workspace, input),
  ),
};
