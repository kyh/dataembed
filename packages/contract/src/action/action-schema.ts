import { z } from "zod";

import { fieldRefSchema } from "../field/field-ref";
import { objectRefSchema } from "../object/object-ref";
import { recordIdSchema } from "../record/record-ref";
import { jsonObjectSchema, jsonValueSchema } from "../value/value-schema";
import { iconNameSchema } from "../icon";
import { jobSchema } from "../job/job-schema";
import { objectCapabilitySchema } from "../object/object-schema";
import { MAX_RECORDS_PER_WRITE } from "../record/record-schema";
import { pluginIdSchema } from "../plugin/type-id";

export const actionTargetKindSchema = z.enum(["workspace", "object", "records", "field"]);

export type ActionTargetKind = z.infer<typeof actionTargetKindSchema>;

const actionTargetSchema = z
  .object({
    field: fieldRefSchema.optional(),
    object: objectRefSchema.optional(),
    recordIds: z.array(recordIdSchema).max(MAX_RECORDS_PER_WRITE).optional(),
  })
  .describe("Fields by the action's target kind; leave out those it doesn't take");

export type ActionTarget = z.infer<typeof actionTargetSchema>;

export const runActionInput = z.object({
  actionId: z.string().min(1).max(80),
  input: jsonObjectSchema.default({}).describe("The action's input, matching its JSON Schema"),
  pluginId: pluginIdSchema,
  target: actionTargetSchema.default({}),
});

export type RunActionInput = z.infer<typeof runActionInput>;

export const listActionsInput = z.object({
  object: objectRefSchema
    .optional()
    .describe("The actions for this object's records and fields; omit for workspace actions"),
});

export const pluginActionInfoSchema = z.object({
  description: z.string(),
  icon: iconNameSchema,
  id: z.string(),
  /** JSON Schema. */
  input: jsonObjectSchema,
  pluginId: z.string(),
  /** Hidden on, and refused for, objects without them. */
  requires: z.array(objectCapabilitySchema),
  target: actionTargetKindSchema,
  title: z.string(),
});

export type PluginActionInfo = z.infer<typeof pluginActionInfoSchema>;

export const actionResultSchema = z.discriminatedUnion("kind", [
  z.object({ data: jsonValueSchema, kind: z.literal("result"), message: z.string().nullable() }),
  z.object({ job: jobSchema, kind: z.literal("job"), message: z.string().nullable() }),
]);

export type ActionResult = z.infer<typeof actionResultSchema>;
