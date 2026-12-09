import { z } from "zod";

import { fieldRefSchema } from "../field/field-ref.ts";
import { iconNameSchema } from "../icon.ts";
import { jobSchema } from "../job/job-schema.ts";
import { objectRefSchema } from "../object/object-ref.ts";
import { recordWriteSchema } from "../object/object-schema.ts";
import { pluginIdSchema, workspacePluginIdSchema } from "../plugin/type-id.ts";
import { recordIdSchema } from "../record/record-ref.ts";
import { MAX_RECORDS_PER_WRITE } from "../record/record-schema.ts";
import { jsonObjectSchema, jsonValueSchema } from "../value/value-schema.ts";

export const actionTargetKindSchema = z.enum(["workspace", "object", "records", "field"]);

export type ActionTargetKind = z.infer<typeof actionTargetKindSchema>;

const actionTargetSchema = z
  .object({
    field: fieldRefSchema.optional(),
    object: objectRefSchema.optional(),
    recordIds: z
      .array(recordIdSchema)
      .max(MAX_RECORDS_PER_WRITE)
      .optional()
      .describe("A records action's records, in target.object"),
  })
  .describe("Fields by the action's target kind; leave out those it doesn't take");

export type ActionTarget = z.infer<typeof actionTargetSchema>;

export const runActionInput = z.object({
  actionId: z.string().min(1).max(80).describe("The action's id, as actions_list gives it"),
  input: jsonObjectSchema.default({}).describe("The action's input, matching its JSON Schema"),
  pluginId: z
    .union([pluginIdSchema, workspacePluginIdSchema])
    .describe("The id of the plugin offering the action, as actions_list gives it"),
  target: actionTargetSchema.default({}),
});

export type RunActionInput = z.infer<typeof runActionInput>;

export const listActionsInput = z.object({
  object: objectRefSchema
    .optional()
    .describe("The actions for this object's records and fields; omit for workspace actions"),
});

export const pluginActionSummarySchema = z.object({
  /** A workspace plugin action's one procedure: what it `invalidates` is read again once it runs. */
  calls: z.string().optional(),
  description: z.string(),
  icon: iconNameSchema,
  id: z.string(),
  /** JSON Schema. */
  input: jsonObjectSchema,
  pluginId: z.string(),
  /** Hidden on, and refused for, objects without them. */
  requires: z.array(recordWriteSchema),
  target: actionTargetKindSchema,
  title: z.string(),
});

export type PluginActionSummary = z.infer<typeof pluginActionSummarySchema>;

export const actionResultSchema = z.discriminatedUnion("kind", [
  z.object({ data: jsonValueSchema, kind: z.literal("result"), message: z.string().nullable() }),
  z.object({ job: jobSchema, kind: z.literal("job"), message: z.string().nullable() }),
]);

export type ActionResult = z.infer<typeof actionResultSchema>;
