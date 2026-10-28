import { z } from "zod";

import { filterGroupSchema, sortListSchema } from "../crm/filter-schema";
import { attributeRefSchema, objectRefSchema } from "../crm/ref-schema";
import type { Actor, JsonValue, RecordRow } from "../crm/value-schema";
import { recordValuesInput } from "../crm/value-schema";
import type { Attribute } from "../crm/attribute-schema";
import type { CrmObject } from "../object/object-schema";

const objectRef = objectRefSchema;
const recordId = z
  .string()
  .min(1)
  .max(1000)
  .describe("Record id: its key's value (a JSON array of the values for a composite key)");

/**
 * Restrict returned values to these attributes (default: all). The object's label attribute is
 * always returned.
 */
const attributeIds = z
  .array(attributeRefSchema)
  .max(500)
  .optional()
  .describe("Only these attributes (default: all); the label attribute always comes back");

export const listRecordsInput = z.object({
  attributeIds,
  /** Opaque keyset cursor from a previous page's `nextCursor`. */
  cursor: z
    .string()
    .max(4000)
    .optional()
    .describe("nextCursor from the previous page, to continue the same query"),
  /** Overrides the view's filter when given. */
  filter: filterGroupSchema.optional(),
  limit: z.number().int().min(1).max(200).default(50),
  /** Object id or slug. */
  object: objectRef,
  /** Free-text search across the object's text attributes. Overrides the view's search. */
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
    .refine((zone) => {
      try {
        return (
          new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone !== ""
        );
      } catch {
        return false;
      }
    }, "Unknown time zone")
    .optional()
    .describe(
      'IANA time zone date filters are read in, e.g. "Europe/Berlin": which day "today" or "2026-10-25" is (default UTC)',
    ),
  /** Start from a saved view's filter, sorts and search. */
  viewId: z.uuid().optional(),
});
export type ListRecordsInput = z.infer<typeof listRecordsInput>;

export const recordRefInput = z.object({ object: objectRef, recordId });
export type RecordRefInput = z.infer<typeof recordRefInput>;

export const getRecordInput = recordRefInput.extend({ attributeIds });
export type GetRecordInput = z.infer<typeof getRecordInput>;

/** At most this many records are created by one call. */
export const MAX_CREATE_RECORDS = 100;

export const createRecordsInput = z.object({
  object: objectRef,
  records: z
    .array(z.object({ values: recordValuesInput }))
    .min(1)
    .max(MAX_CREATE_RECORDS)
    .describe("The records to create, all or none"),
});
export type CreateRecordsInput = z.infer<typeof createRecordsInput>;

export const updateRecordInput = z.object({
  object: objectRef,
  recordId,
  values: recordValuesInput,
});
export type UpdateRecordInput = z.infer<typeof updateRecordInput>;

export const updateRecordsInput = z.object({
  object: objectRef,
  updates: z
    .array(z.object({ recordId, values: recordValuesInput }))
    .min(1)
    .max(500),
});
export type UpdateRecordsInput = z.infer<typeof updateRecordsInput>;

export const deleteRecordsInput = z.object({
  object: objectRef,
  recordIds: z.array(recordId).min(1).max(500),
});
export type DeleteRecordsInput = z.infer<typeof deleteRecordsInput>;

export const searchRecordsInput = z.object({
  limit: z.number().int().min(1).max(50).default(10),
  object: objectRef,
  query: z.string().max(200).default(""),
});
export type SearchRecordsInput = z.infer<typeof searchRecordsInput>;

export const recordEventsInput = recordRefInput.extend({
  limit: z.number().int().min(1).max(200).default(50),
});

export const commentInput = recordRefInput.extend({
  message: z.string().trim().min(1).max(10_000),
});

/** Labels of referenced records: target object id → record id → label. */
export type ReferenceLabels = Record<string, Record<string, string>>;

export interface RecordPage {
  nextCursor: string | null;
  referenceLabels: ReferenceLabels;
  rows: RecordRow[];
  /** `exact: false` means an estimate (no filter) or a capped count (`count` is the cap). */
  total: { count: number; exact: boolean };
}

/**
 * A write that saved its change to the record's data source, with a note on its bookkeeping in
 * dataembed (its activity and the values of fields stored in dataembed). The write succeeded:
 * retrying it would apply it twice (a create would duplicate the record).
 */
export interface WriteWarning {
  /** Fields stored in dataembed that the note is about; empty for a delete. */
  attributeIds: string[];
  /**
   * - `RECORDING_DELAYED`: the activity and those field values are still being recorded; they
   *   appear once the workspace is next used, a minute later at the earliest. The record
   *   returned doesn't show them yet.
   * - `VALUES_NOT_KEPT`: those field values weren't kept, because the record was deleted at the
   *   same time.
   */
  code: "RECORDING_DELAYED" | "VALUES_NOT_KEPT";
  message: string;
  /** Canonical ids of the records affected. */
  recordIds: string[];
}

/**
 * The data of an `OUTCOME_UNKNOWN` error: a create, update or delete whose change may or may not
 * have reached its database (the connection broke while it was saving, and the database couldn't
 * be asked). `recordIds` are the records it touched: check them before making the change again.
 * If it was saved, its activity is recorded once the database answers.
 */
export const outcomeUnknownData = z.object({ recordIds: z.array(z.string()) });
export type OutcomeUnknownData = z.infer<typeof outcomeUnknownData>;

/** The typed errors of record writes with a source part. */
export const recordWriteErrors = {
  OUTCOME_UNKNOWN: {
    data: outcomeUnknownData,
    message: "Couldn't confirm the change was saved.",
  },
};

/** The HTTP status of each record write error (handlers' `errorStatusMap`). */
export const RECORD_WRITE_ERROR_STATUS = { OUTCOME_UNKNOWN: 502 } as const;

/**
 * A field an event's write changed, before → after. A `superseded` change is a value the record
 * never showed: a later edit of the field was recorded first (writes are ordered by when they
 * reached the record, and may be recorded in another order), so the field went from the earlier
 * value straight to that edit's. It has no before, and the field's before → after chain runs over
 * the other changes; the field holds the latest write's value either way.
 */
export type RecordChange =
  | { after: JsonValue; attributeId: string; before: JsonValue; superseded?: undefined }
  | { after: JsonValue; attributeId: string; superseded: true };

export const recordEventKindSchema = z.enum([
  "created",
  "updated",
  "deleted",
  "enriched",
  "comment",
]);
export type RecordEventKind = z.infer<typeof recordEventKindSchema>;

export interface RecordEvent {
  actor: Actor;
  changes: RecordChange[];
  createdAt: string;
  id: string;
  kind: RecordEventKind;
  message: string | null;
  objectId: string;
  recordId: string;
}

/** Records on other objects that reference this one (the inverse side of a reference). */
export interface RelatedRecords {
  attribute: Attribute;
  object: CrmObject;
  rows: RecordRow[];
  total: number;
}

export interface RecordSearchResult {
  id: string;
  label: string;
}
