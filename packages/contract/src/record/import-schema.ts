/**
 * Importing rows into an object's table (`records.import`): one batch, written all or none. Each
 * row is inserted, or, when it matches a record already there, skipped, updated or failed as the
 * call says. A dry run writes nothing and answers what the batch would do. Client-safe.
 */
import { z } from "zod";

import { attributeRefSchema, objectRefSchema } from "../crm/ref-schema";
import { recordValuesInput } from "../crm/value-schema";

/** At most this many rows are imported by one call. */
export const MAX_IMPORT_ROWS = 500;

/** An import lists at most this many of the rows that fail (`failed` counts them all). */
export const MAX_IMPORT_FAILURES = 100;

/** Attributes a row is matched by at most: a composite key's. */
export const MAX_IMPORT_MATCH = 3;

/** What a row that matches a record does: nothing, update the record, or fail the batch. */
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

/** A row that can't be imported: where it is in `rows`, the field at fault when one is, why. */
export const importFailureSchema = z.object({
  attributeId: z.string().nullable(),
  index: z.number().int().nonnegative(),
  message: z.string(),
});
export type ImportFailure = z.infer<typeof importFailureSchema>;

/**
 * The data of a batch's BAD_REQUEST for its failing rows: the first one's place in `rows` (its
 * message doesn't number it: a caller numbers rows as it counts them), and its field when it has one.
 */
export const importRefusedData = z.object({
  attributeId: z.string().optional(),
  index: z.number().int().nonnegative(),
});
export type ImportRefusedData = z.infer<typeof importRefusedData>;

/**
 * What a batch did, or in a dry run would do: rows inserted, records updated, rows skipped. A
 * batch with a failed row writes nothing, so only a dry run answers with failures.
 */
export const importResultSchema = z.object({
  /**
   * One entry per record the batch changed, what `activity.undo` takes to put its values back.
   * The batch's own entry (its counts) is in the activity log, not here: it isn't undone.
   */
  activityIds: z.array(z.string()),
  dryRun: z.boolean(),
  /** How many rows fail. */
  failed: z.number().int().nonnegative(),
  /** The first `MAX_IMPORT_FAILURES` of them, in row order. */
  failures: z.array(importFailureSchema).max(MAX_IMPORT_FAILURES),
  inserted: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  updated: z.number().int().nonnegative(),
});
export type ImportResult = z.infer<typeof importResultSchema>;
