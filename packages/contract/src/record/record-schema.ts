import { z } from "zod";

import { fieldRefSchema } from "../field/field-ref.ts";
import { fieldSchema } from "../field/field-schema.ts";
import { filterGroupSchema, sortListSchema } from "../filter/filter-schema.ts";
import { objectRefSchema } from "../object/object-ref.ts";
import { dataObjectSchema } from "../object/object-schema.ts";
import { formatCount } from "../text.ts";
import type { JsonValue } from "../value/value-schema.ts";
import {
  isCalendarDate,
  isJsonObject,
  jsonValueSchema,
  provenanceSchema,
  recordValuesInput,
} from "../value/value-schema.ts";
import { recordIdSchema } from "./record-ref.ts";

const fields = z
  .array(fieldRefSchema)
  .max(500)
  .optional()
  .describe("Only these fields (default: all); the label field always comes back");

const TIME_ZONE_PATTERN = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/u;

export const isKnownTimeZone = (timeZone: string) => {
  if (!TIME_ZONE_PATTERN.test(timeZone)) {
    return false;
  }

  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
};

/** `id` is the primary key's canonical text: a JSON array for a composite key. */
export const dataRecordSchema = z.object({
  id: z.string(),
  values: z.record(z.string(), jsonValueSchema),
});

export type DataRecord = z.infer<typeof dataRecordSchema>;

export const listRecordsInput = z.object({
  fields,
  /** A page it continues has no total: the first page's stands. */
  cursor: z
    .string()
    .max(4000)
    .optional()
    .describe("nextCursor from the previous page, to continue the same query"),
  dateRange: z
    .object({
      field: fieldRefSchema,
      from: z.string().refine(isCalendarDate),
      to: z.string().refine(isCalendarDate),
    })
    .refine(({ from, to }) => from <= to, "The start must not follow the end")
    .optional()
    .describe("Inclusive YYYY-MM-DD range within the filtered records"),
  filter: filterGroupSchema.optional(),
  group: z
    .object({
      field: fieldRefSchema.describe("A select field of the object"),
      value: z
        .string()
        .min(1)
        .max(200)
        .nullable()
        .describe("One of its option values; null for records holding none of them"),
    })
    .optional()
    .describe("One board column within the filtered records"),
  limit: z.number().int().min(1).max(200).default(50),
  object: objectRefSchema,
  search: z.string().max(200).optional().describe("Case-insensitive text search"),
  sorts: sortListSchema
    .optional()
    .describe("Sort keys, the first deciding first (default: key order)"),
  timeZone: z
    .string()
    .max(64)
    .refine(isKnownTimeZone, "Unknown time zone")
    .optional()
    .describe('IANA time zone date filters are read in, e.g. "Europe/Berlin" (default UTC)'),
  viewId: z
    .uuid()
    .optional()
    .describe(
      "A view's id, as objects_get lists them: its filter and sorts fill in for those left out",
    ),
});

export type ListRecordsInput = z.infer<typeof listRecordsInput>;

export const recordRefInput = z.object({ object: objectRefSchema, recordId: recordIdSchema });

export const getRecordInput = recordRefInput.extend({ fields });

export const MAX_CREATE_RECORDS = 100;

export const MAX_RECORDS_PER_WRITE = 500;

export const createRecordsInput = z.object({
  object: objectRefSchema,
  records: z
    .array(z.object({ values: recordValuesInput }))
    .min(1)
    .max(MAX_CREATE_RECORDS)
    .describe("The records to create, all or none"),
});

const provenanceInput = z
  .record(fieldRefSchema, provenanceSchema.omit({ actor: true }))
  .refine((provenance) => Object.keys(provenance).length <= 500, "At most 500 at once")
  .optional()
  .describe("Evidence for values written, keyed like values: sources, model, reasoning");

export const updateRecordsInput = z.object({
  object: objectRefSchema,
  records: z
    .array(
      z.object({
        provenance: provenanceInput,
        recordId: recordIdSchema,
        values: recordValuesInput,
      }),
    )
    .min(1)
    .max(MAX_RECORDS_PER_WRITE)
    .describe(
      "The records to change, all or none: each its id, the values to write and their evidence",
    ),
});

export const MAX_SEED_RECORDS = 10_000;

export const seedRecordsInput = z.object({
  count: z.number().int().min(1).max(MAX_SEED_RECORDS).describe("How many"),
  object: objectRefSchema,
});

export const seededRecordsSchema = z.object({
  activityIds: z.array(z.string()),
  created: z.number().int(),
  stoppedBy: z.string().nullable().describe("Why it stopped short: the records before stand"),
});

export type SeededRecords = z.infer<typeof seededRecordsSchema>;

export const deleteRecordsInput = z.object({
  object: objectRefSchema,
  recordIds: z
    .array(recordIdSchema)
    .min(1)
    .max(MAX_RECORDS_PER_WRITE)
    .describe("The records to delete, by id as records_list or records_search gives it"),
});

/** A search that names no object looks through this many: the first listed ones with a key. */
export const SEARCHED_OBJECTS = 8;

export const searchRecordsInput = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(10)
    .describe("Most results from each object searched"),
  object: objectRefSchema.optional(),
  query: z
    .string()
    .max(200)
    .default("")
    .describe(
      "Text to find in records' labels (in text and select fields of an object without a label field); empty gives the first records",
    ),
});

/** Labels of referenced records: target object id → record id → label. */
export const referenceLabelsSchema = z.record(z.string(), z.record(z.string(), z.string()));

export type ReferenceLabels = z.infer<typeof referenceLabelsSchema>;

const recordTotalSchema = z.object({
  count: z.number(),
  kind: z.enum(["exact", "estimate", "at_least"]),
});

export type RecordTotal = z.infer<typeof recordTotalSchema>;

const COUNT_MARKS: Record<RecordTotal["kind"], (digits: string) => string> = {
  at_least: (digits) => `${digits}+`,
  estimate: (digits) => `~${digits}`,
  exact: (digits) => digits,
};

export const countLabel = ({ count, kind }: RecordTotal) => COUNT_MARKS[kind](formatCount(count));

export const recordPageSchema = z.object({
  nextCursor: z.string().nullable(),
  referenceLabels: referenceLabelsSchema,
  records: z.array(dataRecordSchema),
  /** First page only; null on the pages a cursor continues. */
  total: recordTotalSchema.nullable(),
});

export type RecordPage = z.infer<typeof recordPageSchema>;

export const withTotal = (page: RecordPage, delta: number) => ({
  ...page,
  total:
    page.total === null ? null : { ...page.total, count: Math.max(0, page.total.count + delta) },
});

/** Each group of related records carries this many; its total counts them all. */
export const RELATED_RECORD_LIMIT = 20;

export const relatedRecordsSchema = z.object({
  field: fieldSchema,
  fields: z.array(fieldSchema),
  object: dataObjectSchema,
  records: z.array(dataRecordSchema),
  total: recordTotalSchema,
});

export type RelatedRecords = z.infer<typeof relatedRecordsSchema>;

/** `object`: the slug of the object the record is in. */
export const recordSearchResultSchema = z.object({
  id: z.string(),
  label: z.string(),
  object: z.string(),
});

export type RecordSearchResult = z.infer<typeof recordSearchResultSchema>;

/** A reference's value as the record id `ReferenceLabels` keys it by; null when empty. */
export const referenceIdOf = (value: JsonValue | undefined) => {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  return Array.isArray(value) || isJsonObject(value) ? JSON.stringify(value) : String(value);
};

export const referenceLabelOf = (
  labels: ReferenceLabels,
  targetObjectId: string,
  recordId: string,
) => labels[targetObjectId]?.[recordId] ?? recordId;

/** Every page's labels in one map: a later page's label for a record wins. */
export const mergeReferenceLabels = (pages: readonly Pick<RecordPage, "referenceLabels">[]) => {
  const merged: ReferenceLabels = {};

  for (const page of pages) {
    for (const [objectId, labels] of Object.entries(page.referenceLabels)) {
      merged[objectId] = { ...merged[objectId], ...labels };
    }
  }

  return merged;
};
