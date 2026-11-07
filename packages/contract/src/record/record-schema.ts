import { z } from "zod";

import { filterGroupSchema, sortListSchema } from "../crm/filter-schema";
import { attributeRefSchema, objectRefSchema, recordIdSchema } from "../crm/ref-schema";
import type { Actor, JsonValue, RecordRow } from "../crm/value-schema";
import { recordValuesInput } from "../crm/value-schema";
import type { Attribute } from "../crm/attribute-schema";
import type { CrmObject } from "../object/object-schema";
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

export const updateRecordInput = z.object({
  object: objectRefSchema,
  recordId: recordIdSchema,
  values: recordValuesInput,
});

export const updateRecordsInput = z.object({
  object: objectRefSchema,
  updates: z
    .array(z.object({ recordId: recordIdSchema, values: recordValuesInput }))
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
  /**
   * How many records the query matches, counted for the first page only (a call without a
   * cursor); null on the pages a cursor continues. `exact: false` means an estimate (no filter)
   * or a capped count (`count` is the cap).
   */
  total: { count: number; exact: boolean } | null;
}

/** The page with its total moved by `delta`, never below 0; a page with no total keeps none. */
export const withTotal = (page: RecordPage, delta: number): RecordPage => ({
  ...page,
  total:
    page.total === null ? null : { ...page.total, count: Math.max(0, page.total.count + delta) },
});

/**
 * A record a write saved: as stored (`readBack: true`, as `records.get` returns it), or only its
 * canonical id (`readBack: false`) when the write read nothing back: the caller can't read records
 * (no `records:read`), or reading it failed or took too long (deleted meanwhile, our database
 * slow or down). Either way it was saved: read it with `records.get`, never write it again.
 */
export type WrittenRecord = (RecordRow & { readBack: true }) | { id: string; readBack: false };

/**
 * The row a written record shows as: the record as stored, or null when the write returned its id
 * alone (`readBack: false`: it couldn't read the record back, the read failing or taking too
 * long, our database slow or down after the change was saved). Such a record replaces nothing on
 * screen (it would blank every field); the caller keeps what it shows and lets a refetch bring
 * the stored values.
 */
export const readBackRow = (record: WrittenRecord): RecordRow | null =>
  record.readBack ? { cells: record.cells, id: record.id, values: record.values } : null;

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

export const RECORD_EVENT_KINDS = ["created", "updated", "deleted", "enriched", "comment"] as const;
export type RecordEventKind = (typeof RECORD_EVENT_KINDS)[number];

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

/** One entry of the workspace's activity feed (`records.activity`): a write or a note on a record. */
export interface ActivityEntry {
  actorName: string;
  createdAt: string;
  /** The activity event's id. */
  id: string;
  kind: RecordEventKind;
  objectId: string;
  objectLabel: string;
  recordId: string;
}

/** Records on other objects that reference this one (the inverse side of a reference). */
export interface RelatedRecords {
  /** The reference attribute that points at the record. */
  attribute: Attribute;
  /** Every attribute of `object` (as `objects.get` has them), to show its rows by. */
  attributes: Attribute[];
  object: CrmObject;
  rows: RecordRow[];
  total: number;
}

export interface RecordSearchResult {
  id: string;
  label: string;
}

/** The label of a referenced record, falling back to its id. */
export const referenceLabelOf = (
  labels: ReferenceLabels,
  targetObjectId: string,
  recordId: string,
): string => labels[targetObjectId]?.[recordId] ?? recordId;

/** Record ids starting with `~` are display-only ids of keyless tables: no page, no writes. */
export const isAddressableRecordId = (recordId: string): boolean => !recordId.startsWith("~");
