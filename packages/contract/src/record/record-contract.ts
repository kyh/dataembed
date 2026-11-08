import { openapi } from "@orpc/openapi";
import { z } from "zod";

import type { AgentAccess } from "../access";
import { access } from "../access";
import { activityIdsSchema } from "../activity/activity-schema";
import { workspaceBase } from "../base";
import { recordRowSchema } from "../crm/value-schema";
import { aggregateRecordsInput, aggregateResultSchema } from "./aggregate-schema";
import { importRecordsInput, importResultSchema, MAX_IMPORT_ROWS } from "./import-schema";
import {
  createRecordsInput,
  deleteRecordsInput,
  getRecordInput,
  listRecordsInput,
  MAX_CREATE_RECORDS,
  MAX_RECORDS_PER_WRITE,
  recordPageSchema,
  recordRefInput,
  recordSearchResultSchema,
  referenceLabelsSchema,
  relatedRecordsSchema,
  searchRecordsInput,
  updateRecordInput,
  updateRecordsInput,
} from "./record-schema";

const reads: AgentAccess = { callers: "agents", idempotent: true, kind: "read", scope: "read" };

/** Records a write saved, as stored, with the activity entries that undo it. */
const writtenRecords = z.object({
  activityIds: activityIdsSchema,
  records: z.array(recordRowSchema),
});

/**
 * Updates: they overwrite what is stored, and repeat harmlessly; `activity.undo` undoes them by
 * the `activityIds` they return. Every write's entries change the activity log's reads.
 */
const changes: AgentAccess = {
  callers: "agents",
  destructive: true,
  idempotent: true,
  invalidates: ["records", "activity"],
  kind: "write",
  scope: "write",
};

export const recordContract = {
  aggregate: workspaceBase
    .meta(
      openapi({
        description:
          'Counts records, or sums, averages or finds the least or most of an attribute, per group: deals by stage is { groupBy: [{ attributeId: "stage" }], measures: [{ fn: "count" }, { fn: "sum", attributeId: "amount" }] }; a date groups by a bucket (month). filter, search and viewId work as in records_list. Each group names its groupings by slug (a bucket as slug_month, its first day; a reference as { id, label }) and its measures count or fn_slug (sum_amount); truncated: more groups than limit. Use it rather than paging through records to count or total them.',
        summary: "Aggregate records",
      }),
      access(reads),
    )
    .input(aggregateRecordsInput)
    .output(aggregateResultSchema),

  create: workspaceBase
    .meta(
      openapi({
        description: `Creates 1–${MAX_CREATE_RECORDS} records of one object, all or none. Values are keyed by attribute slug (or id, or label); a select takes an option value, a reference the target record's id (records_search finds it), null leaves a value empty. Check workspace_describe for required attributes, and look for an existing record before creating a likely duplicate. When the connection broke while saving, the error says so: read the records before trying again.`,
        summary: "Create records",
      }),
      access({
        callers: "agents",
        invalidates: ["records", "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(createRecordsInput)
    .output(writtenRecords),

  delete: workspaceBase
    .meta(
      openapi({
        description: `Deletes 1–${MAX_RECORDS_PER_WRITE} records of one object, all or none: from its table, a connected database's included. It can't be undone: confirm with the user first.`,
        summary: "Delete records",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: ["records", "activity"],
        irreversible: true,
        kind: "write",
        scope: "write",
      }),
    )
    .input(deleteRecordsInput)
    .output(z.object({ activityIds: activityIdsSchema, deleted: z.number() })),

  get: workspaceBase
    .meta(
      openapi({
        description:
          "Reads one record with its values in full (records_list and write results shorten long text, and name what they shortened in truncated). attributeIds reads only those attributes (and the label), for a record too large to read whole.",
        summary: "Get a record",
      }),
      access(reads),
    )
    .input(getRecordInput)
    .output(z.object({ record: recordRowSchema, referenceLabels: referenceLabelsSchema })),

  import: workspaceBase
    .meta(
      openapi({
        description: `Imports 1–${MAX_IMPORT_ROWS} rows into an object's table, all or none (one call per batch of a larger file). A row matching a record by match is skipped, updated or failed as onConflict says; one matching several records fails. dryRun: true writes nothing and answers the counts and the failing rows: run it first. activity_undo with the activityIds it returns puts back the values of the records it updated; the records it added stay.`,
        summary: "Import records",
      }),
      access({
        callers: "agents",
        destructive: true,
        invalidates: ["records", "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(importRecordsInput)
    .output(importResultSchema),

  list: workspaceBase
    .meta(
      openapi({
        description:
          'Lists an object\'s records a page at a time, filtered, sorted and searched (search: free text across its text attributes; records_search finds a record by its label instead). Filter conditions name an attribute by slug with an operator from workspace_describe\'s filterOperators, e.g. { attributeId: "industry", operator: "inArray", value: ["software"] }: a select by its option values, a reference by the ids of records it points at (a company\'s people: { attributeId: "company", operator: "eq", value: "<the company\'s id>" }). viewId starts from a saved view; group lists one column of a board. Returns each record\'s id, label, url and non-empty values by slug (text over 300 characters shortened, and named with its full length in truncated: records_get reads it whole), the total on the first page (an estimate when exact is false; null on the pages a cursor continues) and nextCursor for the next page. Prefer a precise filter over paging through everything.',
        summary: "List records",
      }),
      access(reads),
    )
    .input(listRecordsInput)
    .output(recordPageSchema),

  related: workspaceBase
    .meta(
      openapi({
        description:
          "Records on other objects that point at this one (a company's people, its deals), grouped by the attribute that points, each group with its total.",
        summary: "Related records",
      }),
      access(reads),
    )
    .input(recordRefInput)
    .output(z.object({ related: z.array(relatedRecordsSchema) })),

  search: workspaceBase
    .meta(
      openapi({
        description:
          "Finds an object's records by their label (the attribute that names them), best matches first: how to turn a name into a record id, e.g. for a reference value. To match other attributes, use records_list.",
        summary: "Search records",
      }),
      access(reads),
    )
    .input(searchRecordsInput)
    .output(z.object({ results: z.array(recordSearchResultSchema) })),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Changes the values given on one record and keeps the rest; null clears a value. provenance keeps the evidence for a value with the change (its sources, reasoning). Never write back a value records_list or a write result shortened (it names those in truncated): read it whole with records_get first, or the rest of the text is lost. activity_undo with the activityIds it returns puts the values back.",
        summary: "Update a record",
      }),
      access(changes),
    )
    .input(updateRecordInput)
    .output(z.object({ activityIds: activityIdsSchema, record: recordRowSchema })),

  updateMany: workspaceBase
    .meta(
      openapi({
        description: `Applies 1–${MAX_RECORDS_PER_WRITE} record updates of one object in one call, all or none (bulk edits, fixes across records): each changes the values it gives and keeps the rest. As with records_update, never write back a shortened value; activity_undo with the activityIds it returns undoes them all.`,
        summary: "Update records",
      }),
      access(changes),
    )
    .input(updateRecordsInput)
    .output(writtenRecords),
};
