import { type } from "@orpc/contract";
import { openapi } from "@orpc/openapi";

import type { AgentAccess } from "../access";
import { access } from "../access";
import { workspaceBase } from "../base";
import type { RecordRow } from "../crm/value-schema";
import type {
  ActivityEntry,
  RecordEvent,
  RecordPage,
  RecordSearchResult,
  ReferenceLabels,
  RelatedRecords,
} from "./record-schema";
import {
  commentInput,
  createRecordsInput,
  deleteRecordsInput,
  getRecordInput,
  listRecordsInput,
  MAX_CREATE_RECORDS,
  MAX_RECORDS_PER_WRITE,
  recordEventsInput,
  recordRefInput,
  searchRecordsInput,
  updateRecordInput,
  updateRecordsInput,
} from "./record-schema";

const reads: AgentAccess = { callers: "agents", idempotent: true, kind: "read", scope: "read" };

/** Updates: they overwrite what is stored, and repeat harmlessly; the activity log undoes them. */
const changes: AgentAccess = {
  callers: "agents",
  destructive: true,
  idempotent: true,
  invalidates: ["records"],
  kind: "write",
  scope: "write",
};

export const recordContract = {
  activity: workspaceBase
    .meta(
      openapi({
        description:
          "The workspace's recent activity, newest first: the last 20 records created, changed, deleted or noted, across every object, each with who did it and when. records_events lists one record's activity in full.",
        summary: "Recent activity",
      }),
      access(reads),
    )
    .output(type<{ activity: ActivityEntry[] }>()),

  comment: workspaceBase
    .meta(
      openapi({
        description: "Adds a note to a record's timeline, as the person this credential acts for.",
        summary: "Add a note to a record's timeline",
      }),
      access({
        callers: "agents",
        invalidates: ["records.events", "records.activity"],
        kind: "write",
        scope: "write",
      }),
    )
    .input(commentInput)
    .output(type<{ event: RecordEvent }>()),

  create: workspaceBase
    .meta(
      openapi({
        description: `Creates 1–${MAX_CREATE_RECORDS} records of one object, all or none. Values are keyed by attribute slug (or id, or label); a select takes an option value, a reference the target record's id (records_search finds it), null leaves a value empty. Check workspace_describe for required attributes, and look for an existing record before creating a likely duplicate. When the connection broke while saving, the error says so: read the records before trying again.`,
        summary: "Create records",
      }),
      access({ callers: "agents", invalidates: ["records"], kind: "write", scope: "write" }),
    )
    .input(createRecordsInput)
    .output(type<{ records: RecordRow[] }>()),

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
        invalidates: ["records"],
        irreversible: true,
        kind: "write",
        scope: "write",
      }),
    )
    .input(deleteRecordsInput)
    .output(type<{ deleted: number }>()),

  events: workspaceBase
    .meta(
      openapi({
        description:
          "A record's activity, newest first: who created or changed it (each change with its value before and after, and the evidence given for it) and notes.",
        summary: "Record timeline",
      }),
      access(reads),
    )
    .input(recordEventsInput)
    .output(type<{ events: RecordEvent[] }>()),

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
    .output(type<{ record: RecordRow; referenceLabels: ReferenceLabels }>()),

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
    .output(type<RecordPage>()),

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
    .output(type<{ related: RelatedRecords[] }>()),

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
    .output(type<{ results: RecordSearchResult[] }>()),

  update: workspaceBase
    .meta(
      openapi({
        description:
          "Changes the values given on one record and keeps the rest; null clears a value. provenance keeps the evidence for a value with the change (its sources, reasoning). Never write back a value records_list or a write result shortened (it names those in truncated): read it whole with records_get first, or the rest of the text is lost.",
        summary: "Update a record",
      }),
      access(changes),
    )
    .input(updateRecordInput)
    .output(type<{ record: RecordRow }>()),

  updateMany: workspaceBase
    .meta(
      openapi({
        description: `Applies 1–${MAX_RECORDS_PER_WRITE} record updates of one object in one call, all or none (bulk edits, fixes across records): each changes the values it gives and keeps the rest. As with records_update, never write back a shortened value.`,
        summary: "Update records",
      }),
      access(changes),
    )
    .input(updateRecordsInput)
    .output(type<{ records: RecordRow[] }>()),
};
