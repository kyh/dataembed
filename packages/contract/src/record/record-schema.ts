import { z } from "zod";

import { filterGroupSchema, sortListSchema } from "../crm/filter-schema";
import { attributeRefSchema, objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import { attributeSchema } from "../crm/attribute-schema";
import type { JsonValue } from "../crm/value-schema";
import {
  isJsonObject,
  provenanceSchema,
  recordRowSchema,
  recordValuesInput,
} from "../crm/value-schema";
import { crmObjectSchema } from "../object/object-schema";

/** The object's label attribute is always returned. */
const attributeIds = z
  .array(attributeRefSchema)
  .max(500)
  .optional()
  .describe("Only these attributes (default: all); the label attribute always comes back");

export const isKnownTimeZone = (timeZone: string) => {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
};

export const listRecordsInput = z.object({
  attributeIds,
  /** A page it continues has no total: the first page's stands. */
  cursor: z
    .string()
    .max(4000)
    .optional()
    .describe("nextCursor from the previous page, to continue the same query"),
  filter: filterGroupSchema.optional(),
  group: z
    .object({
      attributeId: attributeRefSchema.describe("A select field of the object"),
      value: z
        .string()
        .min(1)
        .max(200)
        .nullable()
        .describe("One of its option values; null for records holding none of them"),
    })
    .optional()
    .describe(
      "Only the records in one column of a board: their select field holds this option; applied on top of the filter",
    ),
  limit: z.number().int().min(1).max(200).default(50),
  object: objectRefSchema,
  search: z
    .string()
    .max(200)
    .optional()
    .describe("Free text matched case-insensitively across the object's text attributes"),
  sorts: sortListSchema.optional(),
  timeZone: z
    .string()
    .max(64)
    .refine(isKnownTimeZone, "Unknown time zone")
    .optional()
    .describe('IANA time zone date filters are read in, e.g. "Europe/Berlin" (default UTC)'),
  viewId: z.uuid().optional(),
});
export type ListRecordsInput = z.infer<typeof listRecordsInput>;

export const recordRefInput = z.object({ object: objectRefSchema, recordId: recordIdSchema });

export const getRecordInput = recordRefInput.extend({ attributeIds });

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

/** No actor: the change's is its writer, so a caller can't name another. */
const provenanceInput = z
  .record(attributeRefSchema, provenanceSchema.omit({ actor: true }))
  .refine((provenance) => Object.keys(provenance).length <= 500, "At most 500 at once")
  .optional()
  .describe("Evidence for values written, keyed like values: sources, model, reasoning");

export const updateRecordInput = z.object({
  object: objectRefSchema,
  provenance: provenanceInput,
  recordId: recordIdSchema,
  values: recordValuesInput,
});

export const updateRecordsInput = z.object({
  object: objectRefSchema,
  updates: z
    .array(
      z.object({
        provenance: provenanceInput,
        recordId: recordIdSchema,
        values: recordValuesInput,
      }),
    )
    .min(1)
    .max(MAX_RECORDS_PER_WRITE),
});

export const deleteRecordsInput = z.object({
  object: objectRefSchema,
  recordIds: z.array(recordIdSchema).min(1).max(MAX_RECORDS_PER_WRITE),
});

/** A search that names no object looks through this many: the first listed ones with a key. */
export const SEARCHED_OBJECTS = 8;

export const searchRecordsInput = z.object({
  limit: z.number().int().min(1).max(50).default(10),
  object: objectRefSchema.optional(),
  query: z.string().max(200).default(""),
});

/** Labels of referenced records: target object id → record id → label. */
export const referenceLabelsSchema = z.record(z.string(), z.record(z.string(), z.string()));
export type ReferenceLabels = z.infer<typeof referenceLabelsSchema>;

/** `estimate`: unfiltered, from table statistics; `at_least`: counting stopped at `count`. */
const recordTotalSchema = z.object({
  count: z.number(),
  kind: z.enum(["exact", "estimate", "at_least"]),
});
export type RecordTotal = z.infer<typeof recordTotalSchema>;

export const recordPageSchema = z.object({
  nextCursor: z.string().nullable(),
  referenceLabels: referenceLabelsSchema,
  rows: z.array(recordRowSchema),
  /** First page only; null on the pages a cursor continues. */
  total: recordTotalSchema.nullable(),
});
export type RecordPage = z.infer<typeof recordPageSchema>;

export const withTotal = (page: RecordPage, delta: number): RecordPage => ({
  ...page,
  total:
    page.total === null ? null : { ...page.total, count: Math.max(0, page.total.count + delta) },
});

export const relatedRecordsSchema = z.object({
  attribute: attributeSchema,
  attributes: z.array(attributeSchema),
  object: crmObjectSchema,
  rows: z.array(recordRowSchema),
  total: z.number(),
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
export const referenceIdOf = (value: JsonValue | undefined): string | null => {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return Array.isArray(value) || isJsonObject(value) ? JSON.stringify(value) : String(value);
};

export const referenceLabelOf = (
  labels: ReferenceLabels,
  targetObjectId: string,
  recordId: string,
): string => labels[targetObjectId]?.[recordId] ?? recordId;

/** Every page's labels in one map: a later page's label for a record wins. */
export const mergeReferenceLabels = (
  pages: readonly Pick<RecordPage, "referenceLabels">[],
): ReferenceLabels => {
  const merged: ReferenceLabels = {};
  for (const page of pages) {
    for (const [objectId, labels] of Object.entries(page.referenceLabels)) {
      merged[objectId] = { ...merged[objectId], ...labels };
    }
  }
  return merged;
};

/** Record ids starting with `~` are display-only ids of keyless tables: no page, no writes. */
export const isAddressableRecordId = (recordId: string): boolean => !recordId.startsWith("~");
