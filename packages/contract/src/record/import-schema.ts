// One batch, written all or none; a dry run writes nothing and answers what the batch would do.
import { z } from "zod";

import { attributeRefSchema, objectRefSchema } from "../crm/ref-schema";
import { recordValuesInput } from "../crm/value-schema";

export const MAX_IMPORT_ROWS = 500;

export const MAX_IMPORT_FAILURES = 100;

export const MAX_IMPORT_MATCH = 3;

export const IMPORT_CONFLICT_POLICIES = ["skip", "update", "error"] as const;
export const importConflictPolicySchema = z.enum(IMPORT_CONFLICT_POLICIES);
export type ImportConflictPolicy = z.infer<typeof importConflictPolicySchema>;

export const importRecordsInput = z.object({
  dryRun: z
    .boolean()
    .default(false)
    .describe("Write nothing: answer what the import would do, and which rows fail"),
  match: z
    .array(attributeRefSchema)
    .min(1)
    .max(MAX_IMPORT_MATCH)
    .optional()
    .describe("How a row finds its record: the key's attributes (the default), or one other"),
  object: objectRefSchema,
  onConflict: importConflictPolicySchema
    .default("error")
    .describe("A row that matches a record: skip it, update the record, or fail (the default)"),
  rows: z.array(recordValuesInput).min(1).max(MAX_IMPORT_ROWS),
});
export type ImportRecordsInput = z.infer<typeof importRecordsInput>;

export const importFailureSchema = z.object({
  attributeId: z.string().nullable(),
  index: z.number().int().nonnegative(),
  message: z.string(),
});
export type ImportFailure = z.infer<typeof importFailureSchema>;

/** Its message doesn't number the row: a caller numbers rows as it counts them. */
export const importRefusedData = z.object({
  attributeId: z.string().optional(),
  index: z.number().int().nonnegative(),
});
export type ImportRefusedData = z.infer<typeof importRefusedData>;

/** A batch with a failed row writes nothing, so only a dry run answers with failures. */
export const importResultSchema = z.object({
  /** Not the batch's own entry (its counts): that one isn't undone. */
  activityIds: z.array(z.string()),
  dryRun: z.boolean(),
  failed: z.number().int().nonnegative(),
  failures: z.array(importFailureSchema).max(MAX_IMPORT_FAILURES),
  inserted: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
});
export type ImportResult = z.infer<typeof importResultSchema>;
