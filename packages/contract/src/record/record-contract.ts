import { openapi } from "@orpc/openapi";
import { z } from "zod";

import { access, AGENT_READ } from "../access";
import { activityIdsSchema } from "../activity/activity-schema";
import { workspaceBase } from "../base";
import { aggregateRecordsInput, aggregateResultSchema } from "./aggregate-schema";
import { importRecordsInput, importResultSchema, MAX_IMPORT_ROWS } from "./import-schema";
import {
  createRecordsInput,
  crmRecordSchema,
  deleteRecordsInput,
  getRecordInput,
  listRecordsInput,
  MAX_CREATE_RECORDS,
  MAX_RECORDS_PER_WRITE,
  MAX_SEED_RECORDS,
  recordPageSchema,
  recordRefInput,
  recordSearchResultSchema,
  referenceLabelsSchema,
  RELATED_RECORD_LIMIT,
  relatedRecordsSchema,
  SEARCHED_OBJECTS,
  searchRecordsInput,
  seededRecordsSchema,
  seedRecordsInput,
  updateRecordsInput,
} from "./record-schema";

const writtenRecords = z.object({
  activityIds: activityIdsSchema,
  records: z.array(crmRecordSchema),
});

export const recordContract = {
  aggregate: workspaceBase
    .meta(
      openapi({
        description:
          'Counts records, or sums, averages or finds the least or most of a field, per group: deals by stage is { groupBy: [{ field: "stage" }], measures: [{ fn: "count" }, { fn: "sum", field: "amount" }] }; a date groups by a bucket (month). filter, search and viewId work as in records_list. A group names its groupings by slug (a bucket as slug_month, its first day; a reference as { id, label }) and its measures count or fn_slug (sum_amount); truncated: more groups than limit.',
        summary: "Aggregate records",
      }),
      access(AGENT_READ),
    )
    .input(aggregateRecordsInput)
    .output(aggregateResultSchema),

  create: workspaceBase
    .meta(
      openapi({
        description: `Creates 1–${MAX_CREATE_RECORDS} records of one object, all or none (records_search turns a name into a reference's id). workspaces_describe says which fields are required; look for an existing record before creating a likely duplicate.`,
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
          "Reads one record with its values in full (records_list and write results shorten long text, and name what they shortened in truncated). fields reads only those fields (and the label), for a record too large to read whole.",
        summary: "Get a record",
      }),
      access(AGENT_READ),
    )
    .input(getRecordInput)
    .output(z.object({ record: crmRecordSchema, referenceLabels: referenceLabelsSchema })),

  import: workspaceBase
    .meta(
      openapi({
        description: `Imports 1–${MAX_IMPORT_ROWS} rows into an object's table, all or none (one call per batch of a larger file). A row matching a record by match is skipped, updated or failed per onConflict; one matching several fails. dryRun: true writes nothing and answers the counts and failing rows: run it first. Otherwise a failing row refuses the batch; a written one answers activityIds: activity_undo puts back what it updated, not what it added.`,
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
          'An object\'s records a page at a time, filtered, sorted and searched. A condition names a field by slug with an operator from workspaces_describe\'s filterOperators: { field: "industry", operator: "inArray", value: ["software"] }; a select takes option values, a reference the ids of records it points at. viewId starts from a saved view; group lists one column of a board. Each record has its id, label, url and non-empty values by slug; the first page has the total, nextCursor the next page.',
        summary: "List records",
      }),
      access(AGENT_READ),
    )
    .input(listRecordsInput)
    .output(recordPageSchema),

  related: workspaceBase
    .meta(
      openapi({
        description: `Records on other objects that point at this one (a company's people, its deals), grouped by the field that points (via), each group with its total and first ${RELATED_RECORD_LIMIT} records: for the rest, records_list on that object filtering via eq this record's id.`,
        summary: "Related records",
      }),
      access(AGENT_READ),
    )
    .input(recordRefInput)
    .output(z.object({ related: z.array(relatedRecordsSchema) })),

  search: workspaceBase
    .meta(
      openapi({
        description: `Finds records whose label (the field naming them) contains query, in label order: how to turn a name into a record id, e.g. for a reference. Many matches: raise limit, or records_list filtering the label field eq the name. Without object, the first ${SEARCHED_OBJECTS} objects not hidden, missing or keyless, limit each; results name their object, skipped those that failed. Other fields: records_list.`,
        summary: "Search records",
      }),
      access(AGENT_READ),
    )
    .input(searchRecordsInput)
    .output(
      z.object({
        results: z.array(recordSearchResultSchema),
        skipped: z.array(z.string()).optional(),
      }),
    ),

  seed: workspaceBase
    .meta(
      openapi({
        description: `Generates up to ${MAX_SEED_RECORDS.toLocaleString("en-US")} test records fitting each field, only when asked for test data. activity_undo with its activityIds deletes them while none changed.`,
        summary: "Seed test records",
      }),
      access({
        callers: "agents",
        invalidates: ["records", "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(seedRecordsInput)
    .output(seededRecordsSchema),

  update: workspaceBase
    .meta(
      openapi({
        description: `Changes 1–${MAX_RECORDS_PER_WRITE} records of one object, all or none: each changes the values it gives and keeps the rest. Never write back a value a list or a write result shortened (named in truncated): read it whole with records_get first. activity_undo with its activityIds puts the values back.`,
        summary: "Update records",
      }),
      access({
        callers: "agents",
        destructive: true,
        idempotent: true,
        invalidates: ["records", "activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(updateRecordsInput)
    .output(writtenRecords),
};
