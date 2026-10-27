import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import { protectedBase } from "../base";
import type { RecordRow } from "../crm/value-schema";
import type {
  RecordEvent,
  RecordPage,
  RecordSearchResult,
  ReferenceLabels,
  RelatedRecords,
  WriteWarning,
} from "./record-schema";
import {
  commentInput,
  createRecordInput,
  recordWriteErrors,
  deleteRecordsInput,
  listRecordsInput,
  recordEventsInput,
  recordRefInput,
  searchRecordsInput,
  updateRecordInput,
  updateRecordsInput,
} from "./record-schema";

export const recordContract = {
  comment: protectedBase
    .meta(openapi({ summary: "Add a note to a record's timeline" }))
    .input(commentInput)
    .output(type<{ event: RecordEvent }>()),

  create: protectedBase
    .errors(recordWriteErrors)
    .meta(
      openapi({
        description:
          "Creates a record. Values are keyed by attribute id; overlay attributes are stored in dataembed, the rest in the object's table. The record comes back as stored, or with only its id (empty values) when it couldn't be read back: the key can't read records, or the read failed or took too long.",
        summary: "Create a record",
      }),
    )
    .input(createRecordInput)
    .output(type<{ record: RecordRow; warning?: WriteWarning }>()),

  delete: protectedBase
    .errors(recordWriteErrors)
    .meta(openapi({ summary: "Delete records" }))
    .input(deleteRecordsInput)
    .output(type<{ deleted: number; warning?: WriteWarning }>()),

  events: protectedBase
    .meta(
      openapi({
        description: "A record's activity: creates, edits (with before/after), enrichments, notes.",
        summary: "Record timeline",
      }),
    )
    .input(recordEventsInput)
    .output(type<{ events: RecordEvent[] }>()),

  get: protectedBase
    .meta(openapi({ summary: "Get a record" }))
    .input(recordRefInput)
    .output(type<{ record: RecordRow; referenceLabels: ReferenceLabels }>()),

  list: protectedBase
    .meta(
      openapi({
        description:
          "Pages through an object's records with filters, sorts and search (keyset paging). Pass viewId to start from a saved view.",
        summary: "List records",
      }),
    )
    .input(listRecordsInput)
    .output(type<RecordPage>()),

  related: protectedBase
    .meta(
      openapi({
        description: "Records on other objects that reference this record, grouped by reference.",
        summary: "Related records",
      }),
    )
    .input(recordRefInput)
    .output(type<{ related: RelatedRecords[] }>()),

  search: protectedBase
    .meta(
      openapi({
        description: "Finds records by their label, for pickers and mentions.",
        summary: "Search records",
      }),
    )
    .input(searchRecordsInput)
    .output(type<{ results: RecordSearchResult[] }>()),

  update: protectedBase
    .errors(recordWriteErrors)
    .meta(
      openapi({
        description:
          "Updates a record. It comes back as stored, or with only its id (empty values) when it couldn't be read back, as for a create.",
        summary: "Update a record",
      }),
    )
    .input(updateRecordInput)
    .output(type<{ record: RecordRow; warning?: WriteWarning }>()),

  updateMany: protectedBase
    .errors(recordWriteErrors)
    .meta(
      openapi({
        description:
          "Applies several record updates (grid paste, bulk edit) in one call. Each record comes back as stored, or with only its id (empty values) when it couldn't be read back, as for a create.",
        summary: "Update records",
      }),
    )
    .input(updateRecordsInput)
    .output(type<{ records: RecordRow[]; warning?: WriteWarning }>()),
};
