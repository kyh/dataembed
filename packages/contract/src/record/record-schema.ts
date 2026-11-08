import { z } from "zod";

import { filterGroupSchema, sortListSchema } from "../crm/filter-schema";
import { attributeRefSchema, objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import { attributeSchema } from "../crm/attribute-schema";
import { provenanceSchema, recordRowSchema, recordValuesInput } from "../crm/value-schema";
import { crmObjectSchema } from "../object/object-schema";
import { objectHref } from "../workspace/workspace-paths";

/**
 * Restrict returned values to these attributes (default: all). The object's label attribute is
 * always returned.
 */
const attributeIds = z
  .array(attributeRefSchema)
  .max(500)
  .optional()
  .describe("Only these attributes (default: all); the label attribute always comes back");

/** Whether `timeZone` names an IANA time zone this runtime knows ("Europe/Berlin", "UTC"). */
export const isKnownTimeZone = (timeZone: string) => {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
};

export const listRecordsInput = z.object({
  attributeIds,
  /**
   * Opaque keyset cursor from a previous page's `nextCursor`. A page it continues has no total
   * (`RecordPage.total`): the first page's stands.
   */
  cursor: z
    .string()
    .max(4000)
    .optional()
    .describe("nextCursor from the previous page, to continue the same query"),
  /** Overrides the view's filter when given. */
  filter: filterGroupSchema.optional(),
  /** One column of a board: on top of the filter, the records whose select field holds `value`. */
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
  /** Object id or slug. */
  object: objectRefSchema,
  /** Free-text search across the object's text attributes. */
  search: z
    .string()
    .max(200)
    .optional()
    .describe("Free text matched case-insensitively across the object's text attributes"),
  /** Overrides the view's sorts when given. */
  sorts: sortListSchema.optional(),
  /**
   * IANA zone the viewer's date filters mean ("is today", "on 2026-10-25"). Defaults to UTC.
   * Unknown zones are rejected.
   */
  timeZone: z
    .string()
    .max(64)
    .refine(isKnownTimeZone, "Unknown time zone")
    .optional()
    .describe(
      'IANA time zone date filters are read in, e.g. "Europe/Berlin": which day "today" or "2026-10-25" is (default UTC)',
    ),
  /** Start from a saved view's filter and sorts. */
  viewId: z.uuid().optional(),
});
export type ListRecordsInput = z.infer<typeof listRecordsInput>;

export const recordRefInput = z.object({ object: objectRefSchema, recordId: recordIdSchema });

/**
 * A record's page in the app, as a path: `/<workspace slug>/objects/<object slug>/<record id>`,
 * the id escaped (a composite key's id is JSON). Prefix the app's origin for a link that leaves
 * the app.
 */
export const recordHref = (workspace: string, objectSlug: string, recordId: string): `/${string}` =>
  `${objectHref(workspace, objectSlug)}/${encodeURIComponent(recordId)}`;

export const getRecordInput = recordRefInput.extend({ attributeIds });

/** At most this many records are created by one call. */
export const MAX_CREATE_RECORDS = 100;

/** At most this many records are updated or deleted by one call (or targeted by one action). */
export const MAX_RECORDS_PER_WRITE = 500;

export const createRecordsInput = z.object({
  object: objectRefSchema,
  records: z
    .array(z.object({ values: recordValuesInput }))
    .min(1)
    .max(MAX_CREATE_RECORDS)
    .describe("The records to create, all or none"),
});

/**
 * Why the values written are what they are, keyed like `values`: kept with the change in the
 * record's activity (an AI fill's sources and reasoning). No actor: the change's is its writer,
 * so a caller can't name another.
 */
const provenanceInput = z
  .record(attributeRefSchema, provenanceSchema.omit({ actor: true }))
  .refine((provenance) => Object.keys(provenance).length <= 500, "At most 500 at once")
  .optional()
  .describe(
    "Evidence for values written, keyed like values: the sources, model and reasoning behind each",
  );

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

export const searchRecordsInput = z.object({
  limit: z.number().int().min(1).max(50).default(10),
  object: objectRefSchema,
  query: z.string().max(200).default(""),
});

/** Labels of referenced records: target object id → record id → label. */
export const referenceLabelsSchema = z.record(z.string(), z.record(z.string(), z.string()));
export type ReferenceLabels = z.infer<typeof referenceLabelsSchema>;

export const recordPageSchema = z.object({
  nextCursor: z.string().nullable(),
  referenceLabels: referenceLabelsSchema,
  rows: z.array(recordRowSchema),
  /**
   * How many records the query matches, counted for the first page only (a call without a
   * cursor); null on the pages a cursor continues. `exact: false` means an estimate (no filter)
   * or a capped count (`count` is the cap).
   */
  total: z.object({ count: z.number(), exact: z.boolean() }).nullable(),
});
export type RecordPage = z.infer<typeof recordPageSchema>;

/** The page with its total moved by `delta`, never below 0; a page with no total keeps none. */
export const withTotal = (page: RecordPage, delta: number): RecordPage => ({
  ...page,
  total:
    page.total === null ? null : { ...page.total, count: Math.max(0, page.total.count + delta) },
});

/** Records on other objects that reference this one (the inverse side of a reference). */
export const relatedRecordsSchema = z.object({
  /** The reference attribute that points at the record. */
  attribute: attributeSchema,
  /** Every attribute of `object` (as `objects.get` has them), to show its rows by. */
  attributes: z.array(attributeSchema),
  object: crmObjectSchema,
  rows: z.array(recordRowSchema),
  total: z.number(),
});
export type RelatedRecords = z.infer<typeof relatedRecordsSchema>;

export const recordSearchResultSchema = z.object({ id: z.string(), label: z.string() });
export type RecordSearchResult = z.infer<typeof recordSearchResultSchema>;

/** The label of a referenced record, falling back to its id. */
export const referenceLabelOf = (
  labels: ReferenceLabels,
  targetObjectId: string,
  recordId: string,
): string => labels[targetObjectId]?.[recordId] ?? recordId;

/** Record ids starting with `~` are display-only ids of keyless tables: no page, no writes. */
export const isAddressableRecordId = (recordId: string): boolean => !recordId.startsWith("~");
