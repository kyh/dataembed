// The one path to records for the API routers, plugins, the copilot and MCP. Customer rows are
// never copied into our database.
import { createHash, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { RecordChange } from "@repo/contract/activity/activity-schema";
import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { JsonValue, Provenance, RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { MAX_CREATE_RECORDS } from "@repo/contract/record/record-schema";
import type {
  ListRecordsInput,
  RecordPage,
  RecordSearchResult,
  ReferenceLabels,
  RelatedRecords,
} from "@repo/contract/record/record-schema";
import { and, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute } from "@repo/db/drizzle-schema";

import { DataSourceError } from "../datasource/errors";
import type { SourceHandle } from "../datasource/handle";
import { isDatabaseUnavailable } from "../datasource/driver-error";
import type { UpdatedRows } from "../datasource/writer";
import { assertWritableRecordId, decodeRecordId } from "../datasource/record-id";
import type {
  ListQuery,
  MatchedId,
  ObjectBinding,
  SourceCondition,
  SourceFilter,
  SourceRow,
  SourceSort,
} from "../datasource/source";
import type { WorkspaceEvent } from "../plugins/events";
import { announceAllAfterResponse } from "../plugins/events";
import { registeredFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import type { NewRecordActivity } from "./activity-log";
import { insertActivity, recordActivity } from "./activity-log";
import type { WriteMode } from "./capabilities";
import { isSortable, valueWriteRefusal } from "./capabilities";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject } from "./dto";
import type { ColumnAttribute } from "./errors";
import {
  badRequest,
  badValue,
  databaseUnavailable,
  forbidden,
  notFound,
  tableChanged,
  toClientError,
} from "./errors";
import type { RegisteredFieldType } from "./field-types";
import { parseFieldValue } from "./field-types";
import { assertConditionAllowed } from "./filter-operators";
import type { LoadObjectRows } from "./metadata";
import {
  bindingOf,
  loadObjectSchema,
  resolveAttribute,
  resolveAttributes,
  resolveKeyedAttributes,
  sameColumns,
} from "./metadata";
import { openSource } from "./sources";
import { toStorableJson, toStorableProvenance } from "./storable-text";
import { MISMATCH_RESYNC_MS, syncInBackground } from "./table-sync";
import { viewConfigFor } from "./views";
import type { WriteLogEntry } from "./write-failures";
import { logWriteFailure, objectLogName } from "./write-failures";

const RECORD_COUNT_CAP = 10_000;
/** A count's own budget: past it, the page comes back without a total. */
const COUNT_TIMEOUT_MS = 5000;
const DEFAULT_LIMIT = 50;
const SEARCH_COLUMN_LIMIT = 20;
const RELATED_REFERENCE_LIMIT = 20;
const RELATED_ROW_LIMIT = 20;
const DEFAULT_TIME_ZONE = "UTC";
const SEARCHABLE_VARIANTS: ReadonlySet<FilterVariant> = new Set(["select", "text"]);

export interface RecordScope {
  attributeOf: ColumnAttribute;
  attributes: AttributeRow[];
  binding: ObjectBinding;
  byId: ReadonlyMap<string, AttributeRow>;
  dto: CrmObject;
  handle: SourceHandle;
  label: AttributeRow | null;
  object: ObjectRow;
  source: DataSourceRow;
  workspace: WorkspaceContext;
}

export const openScope = async (
  workspace: WorkspaceContext,
  ref: string,
  load?: LoadObjectRows,
): Promise<RecordScope> => {
  const {
    attributes,
    dataSource: source,
    object,
  } = await (load ? load(ref) : loadObjectSchema(db, workspace.organizationId, ref));
  const byColumn = new Map(attributes.map((row) => [row.columnName, row]));
  const byId = new Map(attributes.map((row) => [row.id, row]));
  return {
    attributeOf: (columnName) => byColumn.get(columnName) ?? null,
    attributes,
    binding: bindingOf(object, attributes),
    byId,
    dto: toCrmObject(object, source),
    handle: openSource(source),
    label: object.labelAttributeId ? (byId.get(object.labelAttributeId) ?? null) : null,
    object,
    source,
    workspace,
  };
};

export const keyOf = (scope: RecordScope) => {
  const key = scope.binding.primaryKey;
  if (!key || key.length === 0) {
    throw badRequest(
      `${scope.object.labelPlural} has no key, so its records can't be opened or changed. Set a key for it first.`,
    );
  }
  return key;
};

const checkRecordId = (scope: RecordScope, recordId: string) => {
  try {
    decodeRecordId(recordId, keyOf(scope).length);
    assertWritableRecordId(recordId);
  } catch (error) {
    throw toClientError(error);
  }
};

export const definitionOf = (row: AttributeRow): RegisteredFieldType => {
  const definition = registeredFieldType(row.type);
  if (!definition) {
    throw badRequest(`${row.label} has an unknown type "${row.type}".`);
  }
  return definition;
};

const liveAttributes = (rows: readonly AttributeRow[]) => rows.filter(hasLiveColumn);

export const requireAttribute = (scope: RecordScope, ref: string) =>
  resolveAttribute(scope.object.labelPlural, scope.attributes, ref);

/** The label attribute always comes back. */
const requestedAttributes = (scope: RecordScope, refs: readonly string[] | undefined) => {
  if (!refs) {
    return liveAttributes(scope.attributes);
  }
  const named = resolveAttributes(scope.object.labelPlural, scope.attributes, refs);
  const { label } = scope;
  return liveAttributes(label && !named.includes(label) ? [...named, label] : named);
};

const selectColumns = (scope: RecordScope, rows: readonly AttributeRow[]) => [
  ...new Set([
    ...(scope.binding.primaryKey ?? []),
    ...liveAttributes(rows).map((row) => row.columnName),
  ]),
];

/** An `ORPCError` (a create's CONFLICT) already says what happened, and is kept. */
const clientErrorOf = (scope: RecordScope, cause: unknown) =>
  toClientError(cause, scope.attributeOf);

export const run = async <T>(scope: RecordScope, work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    throw clientErrorOf(scope, error);
  }
};

// Up front, rather than sending a query the database can only refuse. A sync starts, in case the
// table is back.
const assertTablePresent = (scope: RecordScope) => {
  if (scope.object.drift === "missing") {
    syncInBackground(scope.source, new Date(Date.now() - MISMATCH_RESYNC_MS));
    throw tableChanged(
      `The table ${scope.object.sourceSchema}.${scope.object.sourceTable} is gone from its database: ${scope.object.labelPlural.toLowerCase()} show again once a sync finds it.`,
    );
  }
};

/** Stable ids for rows of a keyless object (display only; they can't be opened). */
const keylessIds = (rows: readonly SourceRow[]) => {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const hash = createHash("sha256").update(JSON.stringify(row.values)).digest("base64url");
    const base = `~${hash.slice(0, 16)}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}.${count}`;
  });
};

const toRecordRows = (
  scope: RecordScope,
  rows: readonly SourceRow[],
  requested: readonly AttributeRow[],
): RecordRow[] => {
  const ids =
    scope.binding.primaryKey === null ? keylessIds(rows) : rows.map((row) => row.id ?? "");
  const live = liveAttributes(requested);
  return rows.map((row, index) => ({
    id: ids[index] ?? "",
    values: Object.fromEntries(
      live.map((target) => [target.id, row.values[target.columnName] ?? null]),
    ),
  }));
};

const referenceId = (value: JsonValue | undefined) => {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return Array.isArray(value) ? JSON.stringify(value) : String(value);
};

const labelText = (value: JsonValue | undefined) =>
  value === undefined || value === null ? null : String(value);

const isKeyOf = (scope: RecordScope, columns: readonly string[] | undefined) =>
  columns !== undefined && sameColumns(scope.binding.primaryKey, columns);

type Labels = ReferenceLabels[string];

const labelsOf = async (target: RecordScope, recordIds: readonly string[]) => {
  const labels: Labels = {};
  const { label } = target;
  if (!label || !hasLiveColumn(label) || target.binding.primaryKey === null) {
    return labels;
  }
  const rows = await run(target, () =>
    target.handle.reader.getMany(target.binding, [...recordIds], [label.columnName]),
  );
  for (const row of rows) {
    const text = labelText(row.values[label.columnName]);
    if (row.id && text) {
      labels[row.id] = text;
    }
  }
  return labels;
};

/** One batched lookup per target object; references not to its key are skipped. */
export const referenceLabelsOf = async (
  scope: RecordScope,
  rows: readonly RecordRow[],
  requested: readonly AttributeRow[],
): Promise<ReferenceLabels> => {
  const byTarget = new Map<string, AttributeRow[]>();
  for (const target of requested) {
    const reference = target.type === "record_reference" ? target.config.reference : undefined;
    if (reference) {
      byTarget.set(reference.targetObjectId, [
        ...(byTarget.get(reference.targetObjectId) ?? []),
        target,
      ]);
    }
  }
  const valuesOf = (references: readonly AttributeRow[]) =>
    new Set(
      rows.flatMap((row) =>
        references.flatMap((reference) => referenceId(row.values[reference.id]) ?? []),
      ),
    );
  const labels = await Promise.all(
    [...byTarget].map(async ([targetObjectId, references]): Promise<[string, Labels][]> => {
      if (valuesOf(references).size === 0) {
        return [];
      }
      const target = await openScope(scope.workspace, targetObjectId);
      // A value that isn't the target's key (a foreign key to another unique column) is no
      // record id.
      const ids = valuesOf(
        references.filter((reference) =>
          isKeyOf(target, reference.config.reference?.targetColumns),
        ),
      );
      return ids.size > 0 ? [[targetObjectId, await labelsOf(target, [...ids])]] : [];
    }),
  );
  return Object.fromEntries(labels.flat());
};

export const sourceFilterOf = (
  scope: RecordScope,
  filter: FilterGroup | null,
): SourceFilter | null => {
  if (!filter || filter.conditions.length === 0) {
    return null;
  }
  return {
    conditions: filter.conditions.map((condition): SourceCondition => {
      const target = requireAttribute(scope, condition.attributeId);
      assertConditionAllowed(target, definitionOf(target).filterVariant, condition);
      if (!hasLiveColumn(target)) {
        throw badRequest(`${target.label} no longer exists in the source table.`);
      }
      return {
        column: target.columnName,
        operator: condition.operator,
        value: condition.value,
      };
    }),
    join: filter.join,
  };
};

const sourceSortsOf = (scope: RecordScope, sorts: readonly SortItem[]): SourceSort[] =>
  sorts.map((sort) => {
    const target = requireAttribute(scope, sort.attributeId);
    if (!isSortable(target)) {
      throw badRequest(
        hasLiveColumn(target)
          ? `${target.label} can't be sorted: ${definitionOf(target).label} fields don't sort.`
          : `${target.label} can't be sorted: it no longer exists in the source table.`,
      );
    }
    return { column: target.columnName, direction: sort.direction };
  });

const searchColumnsOf = (scope: RecordScope) =>
  liveAttributes(scope.attributes)
    .filter((row) => !row.isArray && SEARCHABLE_VARIANTS.has(definitionOf(row).filterVariant))
    .slice(0, SEARCH_COLUMN_LIMIT)
    .map((row) => row.columnName);

type RowsQuery = Pick<ListQuery, "filter" | "now" | "search" | "timeZone">;
type PageQuery = Pick<ListQuery, "cursor" | "limit" | "select" | "sorts">;

/** One moment for the whole call, so relative dates agree. */
export const rowsQueryOf = (
  scope: RecordScope,
  filter: SourceFilter | null,
  input: { search?: string; timeZone?: string },
): RowsQuery => {
  const searchText = (input.search ?? "").trim();
  return {
    filter,
    now: new Date(),
    search: searchText ? { columns: searchColumnsOf(scope), text: searchText } : null,
    timeZone: input.timeZone ?? DEFAULT_TIME_ZONE,
  };
};

const pageOf = (scope: RecordScope, query: RowsQuery, page: PageQuery) =>
  run(scope, () => scope.handle.reader.list({ ...query, ...page, object: scope.binding }));

/** A count that runs out of its own budget is no total (null), not a failed page. */
const countOrNone = async (scope: RecordScope, query: RowsQuery) => {
  try {
    return await scope.handle.reader.count(
      { ...query, object: scope.binding },
      { cap: RECORD_COUNT_CAP, timeoutMs: COUNT_TIMEOUT_MS },
    );
  } catch (error) {
    if (error instanceof DataSourceError && error.code === "timeout") {
      return null;
    }
    throw clientErrorOf(scope, error);
  }
};

const pageAndCount = (scope: RecordScope, query: RowsQuery, page: PageQuery) =>
  Promise.all([pageOf(scope, query, page), countOrNone(scope, query)]);

type ListRecordsOptions = Omit<ListRecordsInput, "limit"> & { limit?: number };

/** `null`: records holding none of its options (empty, or an option since removed). */
const groupConditionOf = (
  scope: RecordScope,
  group: NonNullable<ListRecordsInput["group"]>,
): FilterGroup => {
  const target = requireAttribute(scope, group.attributeId);
  if (definitionOf(target).filterVariant !== "select") {
    throw badRequest(`group takes a select field; ${target.label} isn't one.`);
  }
  const values = (target.config.options ?? []).map((option) => option.value);
  let condition: FilterGroup["conditions"][number];
  if (group.value !== null) {
    condition = { attributeId: target.id, operator: "eq", value: group.value };
  } else if (values.length === 0) {
    condition = { attributeId: target.id, operator: "isEmpty", value: "" };
  } else {
    condition = { attributeId: target.id, operator: "notInArray", value: values };
  }
  return { conditions: [condition], join: "and" };
};

const bothFilters = (first: SourceFilter | null, second: SourceFilter | null) =>
  first && second ? { conditions: [first, second], join: "and" as const } : (first ?? second);

// The first page carries the query's capped total; the pages a cursor continues don't count again.
// Dates mean calendar days in `input.timeZone`, relative ones counted from one moment of the call.
export const listRecords = async (
  workspace: WorkspaceContext,
  input: ListRecordsOptions,
  load?: LoadObjectRows,
): Promise<RecordPage> => {
  const scope = await openScope(workspace, input.object, load);
  assertTablePresent(scope);
  const view = input.viewId
    ? await viewConfigFor(workspace, input.viewId, scope.object.id, scope.attributes)
    : null;
  const requested = requestedAttributes(scope, input.attributeIds);
  const filter = bothFilters(
    sourceFilterOf(scope, input.filter ?? view?.filter ?? null),
    input.group ? sourceFilterOf(scope, groupConditionOf(scope, input.group)) : null,
  );
  const query = rowsQueryOf(scope, filter, input);
  const pageQuery = {
    cursor: input.cursor ?? null,
    limit: input.limit ?? DEFAULT_LIMIT,
    select: selectColumns(scope, requested),
    sorts: sourceSortsOf(scope, input.sorts ?? view?.sorts ?? []),
  };
  const [page, total] =
    input.cursor === undefined
      ? await pageAndCount(scope, query, pageQuery)
      : [await pageOf(scope, query, pageQuery), null];
  const rows = toRecordRows(scope, page.rows, requested);
  return {
    nextCursor: page.nextCursor,
    referenceLabels: await referenceLabelsOf(scope, rows, requested),
    rows,
    total,
  };
};

type StoredRow = SourceRow & { id: string };

const addMatches = (rows: Map<string, StoredRow>, matches: readonly MatchedId[]) => {
  for (const { requested, row } of matches) {
    if (row.id && !rows.has(requested)) {
      rows.set(requested, { ...row, id: row.id });
    }
  }
  return rows;
};

// Ids match as the database compares them ("01" finds "1"), so writes go under `row.id`, never the
// id as typed. At most two queries: one for canonical ids, one `matchIds` call for the rest.
export const lookUpRows = async (
  scope: RecordScope,
  recordIds: readonly string[],
  select: readonly string[],
): Promise<Map<string, StoredRow>> => {
  const unique = [...new Set(recordIds)];
  const found = new Map<string, StoredRow>();
  if (unique.length === 0) {
    return found;
  }
  keyOf(scope);
  const rows = await run(scope, () =>
    scope.handle.reader.getMany(scope.binding, unique, [...select]),
  );
  const byCanonical = new Map(
    rows.flatMap((row): [string, SourceRow][] => (row.id ? [[row.id, row]] : [])),
  );
  const unmatched: string[] = [];
  for (const id of unique) {
    const row = byCanonical.get(id);
    if (row) {
      found.set(id, { ...row, id });
    } else {
      unmatched.push(id);
    }
  }
  if (unmatched.length === 0) {
    return found;
  }
  const matches = await run(scope, () =>
    scope.handle.reader.matchIds(scope.binding, unmatched, [...select]),
  );
  return addMatches(found, matches);
};

const missingRecord = (scope: RecordScope, recordId: string) =>
  notFound(`No ${scope.object.labelSingular.toLowerCase()} with id ${recordId}.`);

const fetchRecords = async (
  scope: RecordScope,
  recordIds: readonly string[],
  requested: readonly AttributeRow[] = liveAttributes(scope.attributes),
) => {
  const rows = await lookUpRows(scope, recordIds, selectColumns(scope, requested));
  const unique = new Map([...rows.values()].map((row) => [row.id, row]));
  const records = toRecordRows(scope, [...unique.values()], requested);
  const byId = new Map(records.map((record) => [record.id, record]));
  return recordIds.flatMap((id) => {
    const record = byId.get(rows.get(id)?.id ?? "");
    return record ? [record] : [];
  });
};

export const getRecord = async (
  workspace: WorkspaceContext,
  input: { attributeIds?: readonly string[]; object: string; recordId: string },
  load?: LoadObjectRows,
) => {
  const scope = await openScope(workspace, input.object, load);
  assertTablePresent(scope);
  const requested = requestedAttributes(scope, input.attributeIds);
  const [record] = await fetchRecords(scope, [input.recordId], requested);
  if (!record) {
    throw missingRecord(scope, input.recordId);
  }
  return { record, referenceLabels: await referenceLabelsOf(scope, [record], requested) };
};

export const getRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordIds: readonly string[] },
  load?: LoadObjectRows,
) => {
  const scope = await openScope(workspace, input.object, load);
  return await fetchRecords(scope, input.recordIds);
};

export interface ValueWrite {
  target: AttributeRow;
  value: JsonValue;
}

export const columnValues = (writes: readonly ValueWrite[]) =>
  Object.fromEntries(writes.map(({ target, value }) => [target.columnName, value]));

export const parseValues = (
  scope: RecordScope,
  values: Readonly<Record<string, JsonValue>>,
  mode: WriteMode,
): ValueWrite[] =>
  resolveKeyedAttributes(scope.object.labelPlural, scope.attributes, values).map(
    ({ attribute: target, value: raw }) => {
      const refusal = valueWriteRefusal(target, mode);
      if (refusal !== null) {
        throw badValue(target, refusal);
      }
      const field = {
        config: target.config,
        id: target.id,
        isNullable: target.isNullable,
        label: target.label,
      };
      return { target, value: parseFieldValue(definitionOf(target), field, raw) };
    },
  );

/** Cleaned rather than refused: provenance often quotes model or web text. */
const provenanceOf = (
  scope: RecordScope,
  writes: readonly ValueWrite[],
  provenance: Readonly<Record<string, Provenance>> | undefined,
): Map<string, Provenance> => {
  const written = new Set(writes.map(({ target }) => target.id));
  const named = resolveKeyedAttributes(
    scope.object.labelPlural,
    scope.attributes,
    provenance ?? {},
  );
  return new Map(
    named.map(({ attribute: target, value }) => {
      if (!written.has(target.id)) {
        throw badValue(
          target,
          `The update names provenance for ${target.label} but doesn't write it: provenance describes a value written.`,
        );
      }
      return [target.id, toStorableProvenance(value)];
    }),
  );
};

export const assertCan = (scope: RecordScope, allowed: boolean, action: string) => {
  if (!allowed) {
    let reason = "the database doesn't allow it";
    if (scope.source.accessMode === "read_only") {
      reason = "its data source is connected read-only";
    } else if (scope.object.relationKind === "foreign_table") {
      reason = "foreign tables are read-only";
    }
    throw forbidden(`Records of ${scope.object.labelPlural} can't be ${action}: ${reason}.`);
  }
};

const writeFailureOf = (write: WriteLogEntry, cause: unknown) => {
  if (cause instanceof ORPCError) {
    return cause;
  }
  if (isDatabaseUnavailable(cause)) {
    return databaseUnavailable(cause);
  }
  return new ORPCError("INTERNAL_SERVER_ERROR", {
    cause,
    message: `The write failed unexpectedly. Try again; if it keeps failing, report write ${write.id} (the server log has its details).`,
  });
};

// Logged here once, without values, so the routes and agent tools don't log it again (its message
// may quote a query and its values). Nothing after the source's COMMIT rejects: activity is best
// effort.
export const loggedWrite = async <T>(
  kind: WriteLogEntry["kind"],
  object: string,
  work: (write: WriteLogEntry) => Promise<T>,
) => {
  const write: WriteLogEntry = { id: randomUUID(), kind, object };
  try {
    return await work(write);
  } catch (error) {
    const failure = writeFailureOf(write, error);
    logWriteFailure(write, failure);
    throw failure;
  }
};

export const openWrite = async (
  workspace: WorkspaceContext,
  write: WriteLogEntry,
  load?: LoadObjectRows,
) => {
  const scope = await openScope(workspace, write.object, load);
  write.object = objectLogName(scope.object);
  return scope;
};

const sameValue = (a: JsonValue, b: JsonValue) => JSON.stringify(a) === JSON.stringify(b);

const announcementOf = (
  scope: RecordScope,
  entry: NewRecordActivity,
  eventId: string,
): WorkspaceEvent | null => {
  const { workspace } = scope;
  const payload = { eventId, object: scope.dto, recordId: entry.recordId };
  switch (entry.body.kind) {
    case "record_created": {
      return { name: "record.created", payload, workspace };
    }
    case "record_deleted": {
      return { name: "record.deleted", payload, workspace };
    }
    case "record_updated": {
      const attributeIds = entry.body.changes.flatMap((change) =>
        sameValue(change.before, change.after) ? [] : [change.attributeId],
      );
      return attributeIds.length > 0
        ? { name: "record.updated", payload: { ...payload, attributeIds }, workspace }
        : null;
    }
    case "comment": {
      return null;
    }
    default: {
      const unknownKind: never = entry.body;
      return unknownKind;
    }
  }
};

/** At most once, after the response. An update is announced only with a field it changed. */
export const announceWrites = (
  scope: RecordScope,
  entries: readonly NewRecordActivity[],
  eventIds: readonly string[],
) => {
  const batch = {};
  announceAllAfterResponse(
    entries.flatMap((entry, index) => {
      const event = announcementOf(scope, entry, eventIds[index] ?? randomUUID());
      return event ? [{ ...event, batch }] : [];
    }),
  );
};

const logAndAnnounce = async (scope: RecordScope, entries: readonly NewRecordActivity[]) => {
  const ids = await recordActivity(scope.workspace, scope.object, entries);
  announceWrites(scope, entries, ids);
  return ids;
};

export const createConflictOf = (scope: RecordScope, cause: unknown) => {
  if (cause instanceof DataSourceError && cause.conflict) {
    const { id, repeated } = cause.conflict;
    return new ORPCError("CONFLICT", {
      cause,
      message: repeated
        ? `Two of the ${scope.object.labelPlural.toLowerCase()} name id ${id}.`
        : `A ${scope.object.labelSingular.toLowerCase()} with id ${id} already exists.`,
    });
  }
  return cause;
};

/** From the COMMIT on the call never fails, since a retry would create the records twice. */
export const createRecords = (
  workspace: WorkspaceContext,
  input: { object: string; records: readonly { values: Readonly<Record<string, JsonValue>> }[] },
  load?: LoadObjectRows,
) =>
  loggedWrite("create", input.object, async (write) => {
    if (input.records.length === 0 || input.records.length > MAX_CREATE_RECORDS) {
      throw badRequest(`Create between 1 and ${MAX_CREATE_RECORDS} records at once.`);
    }
    const scope = await openWrite(workspace, write, load);
    keyOf(scope);
    assertCan(scope, scope.dto.canInsert, "created");
    const writes = input.records.map((record) => parseValues(scope, record.values, "create"));
    const inserted = await run(scope, async () => {
      try {
        return await scope.handle.writer.insert(scope.binding, writes.map(columnValues));
      } catch (error) {
        throw createConflictOf(scope, error);
      }
    });
    // The writer rolls back an insert into a keyed object that returns a row without its id.
    const created = inserted.flatMap((row, index) =>
      row.id === null ? [] : [{ id: row.id, values: row.values, writes: writes[index] ?? [] }],
    );
    const activityIds = await logAndAnnounce(
      scope,
      created.map(({ id, values, writes: written }) => ({
        body: {
          changes: written.map(({ target }) => ({
            after: toStorableJson(values[target.columnName] ?? null),
            attributeId: target.id,
          })),
          kind: "record_created",
        },
        recordId: id,
      })),
    );
    return { activityIds, records: toRecordRows(scope, inserted, scope.attributes) };
  });

/** Checks no scope: whether an id exists is record data, so callers hold the read scope first. */
export const canonicalRecordIds = async (
  workspace: WorkspaceContext,
  object: string,
  recordIds: readonly string[],
) => {
  const scope = await openScope(workspace, object);
  for (const recordId of recordIds) {
    checkRecordId(scope, recordId);
  }
  const rows = await lookUpRows(scope, recordIds, []);
  return [
    ...new Set(
      recordIds.map((recordId) => {
        const row = rows.get(recordId);
        if (!row) {
          throw missingRecord(scope, recordId);
        }
        return row.id;
      }),
    ),
  ];
};

interface RecordUpdate {
  provenance?: Readonly<Record<string, Provenance>>;
  recordId: string;
  values: Readonly<Record<string, JsonValue>>;
}

export interface CanonicalUpdate {
  provenance: ReadonlyMap<string, Provenance>;
  recordId: string;
  writes: ValueWrite[];
}

// Cleaned to what our database can store: nothing validated what the source returns. A field set to
// the value it held is logged only with provenance, which says why it holds it.
export const updatedEntries = (
  updates: readonly CanonicalUpdate[],
  written: UpdatedRows,
): NewRecordActivity[] => {
  const byRecord = new Map<
    string,
    {
      after: SourceRow | undefined;
      fields: Map<string, { column: string; provenance: Provenance | undefined }>;
    }
  >();
  for (const [index, update] of updates.entries()) {
    const entry = byRecord.get(update.recordId) ?? { after: undefined, fields: new Map() };
    entry.after = written.rows[index] ?? entry.after;
    for (const { target } of update.writes) {
      entry.fields.set(target.id, {
        column: target.columnName,
        provenance: update.provenance.get(target.id),
      });
    }
    byRecord.set(update.recordId, entry);
  }
  return [...byRecord].flatMap(([recordId, { after, fields }]): NewRecordActivity[] => {
    const changes = [...fields].flatMap(([attributeId, { column, provenance }]) => {
      const change = {
        after: toStorableJson(after?.values[column] ?? null),
        attributeId,
        before: toStorableJson(written.before.get(recordId)?.values[column] ?? null),
      };
      if (provenance) {
        return [{ ...change, provenance }];
      }
      return sameValue(change.before, change.after) ? [] : [change];
    });
    return changes.length > 0 ? [{ body: { changes, kind: "record_updated" }, recordId }] : [];
  });
};

const lastRowsOf = (
  scope: RecordScope,
  updates: readonly Pick<CanonicalUpdate, "recordId">[],
  written: UpdatedRows,
) => {
  const last = new Map<string, SourceRow>();
  for (const [index, update] of updates.entries()) {
    const row = written.rows[index];
    if (row) {
      last.set(update.recordId, row);
    }
  }
  return toRecordRows(
    scope,
    updates.flatMap((update) => {
      const row = last.get(update.recordId);
      return row ? [row] : [];
    }),
    scope.attributes,
  );
};

// Every value is checked and every record looked up before anything is written. The rows before are
// read under a row lock, so each change's before is the value it replaced.
const updateAll = async (
  scope: RecordScope,
  updates: readonly RecordUpdate[],
): Promise<{ activityIds: string[]; records: RecordRow[] }> => {
  const planned = updates.map((update) => {
    checkRecordId(scope, update.recordId);
    const writes = parseValues(scope, update.values, "update");
    return {
      provenance: provenanceOf(scope, writes, update.provenance),
      recordId: update.recordId,
      writes,
    };
  });
  const writing = planned.some((update) => update.writes.length > 0);
  if (writing) {
    assertCan(scope, scope.dto.canUpdate, "edited");
  }
  const rows = await lookUpRows(
    scope,
    planned.map((update) => update.recordId),
    writing ? [] : selectColumns(scope, scope.attributes),
  );
  const located = planned.map((update) => {
    const row = rows.get(update.recordId);
    if (!row) {
      throw missingRecord(scope, update.recordId);
    }
    return { row, update: { ...update, recordId: row.id } satisfies CanonicalUpdate };
  });
  const canonical = located.map(({ update }) => update);
  if (!writing) {
    return {
      activityIds: [],
      records: toRecordRows(
        scope,
        located.map(({ row }) => row),
        scope.attributes,
      ),
    };
  }
  const written = await run(scope, () =>
    scope.handle.writer.updateMany(
      scope.binding,
      canonical.map((update) => ({
        recordId: update.recordId,
        values: columnValues(update.writes),
      })),
    ),
  );
  const activityIds = await logAndAnnounce(scope, updatedEntries(canonical, written));
  return { activityIds, records: lastRowsOf(scope, canonical, written) };
};

export const updateRecord = (
  workspace: WorkspaceContext,
  input: RecordUpdate & { object: string },
  load?: LoadObjectRows,
) =>
  loggedWrite("update", input.object, async (write) => {
    const scope = await openWrite(workspace, write, load);
    const {
      activityIds,
      records: [record],
    } = await updateAll(scope, [input]);
    if (!record) {
      throw missingRecord(scope, input.recordId);
    }
    return { activityIds, record };
  });

export const updateRecords = (
  workspace: WorkspaceContext,
  input: { object: string; updates: readonly RecordUpdate[] },
) =>
  loggedWrite("update", input.object, async (write) => {
    const scope = await openWrite(workspace, write);
    return await updateAll(scope, input.updates);
  });

export interface RecordRevert {
  changes: readonly RecordChange[];
  entryId: string;
  recordId: string;
}

const revertedFields = (scope: RecordScope, changes: readonly RecordChange[]) =>
  changes.map((change) => {
    const target = scope.byId.get(change.attributeId);
    if (!target || !hasLiveColumn(target)) {
      throw badRequest(
        `A field this change wrote is gone from ${scope.object.labelPlural}, so it can't be undone.`,
      );
    }
    const refusal = valueWriteRefusal(target, "update");
    if (refusal !== null) {
      throw badValue(target, refusal);
    }
    return { change, target };
  });

// Guarded by the value each change wrote (`RowUpdate.expect`): a field changed since is CONFLICT
// and nothing is written.
export const revertRecordUpdates = (
  workspace: WorkspaceContext,
  objectId: string,
  reverts: readonly RecordRevert[],
) =>
  loggedWrite("update", objectId, async (write) => {
    const scope = await openWrite(workspace, write);
    assertCan(scope, scope.dto.canUpdate, "edited");
    const planned = reverts.map((revert) => ({
      fields: revertedFields(scope, revert.changes),
      revert,
    }));
    const written = await run(scope, () =>
      scope.handle.writer.updateMany(
        scope.binding,
        planned.map(({ fields, revert }) => ({
          expect: Object.fromEntries(
            fields.map(({ change, target }) => [target.columnName, change.after]),
          ),
          recordId: revert.recordId,
          values: Object.fromEntries(
            fields.map(({ change, target }) => [target.columnName, change.before]),
          ),
        })),
      ),
    );
    const updates = planned.map(({ fields, revert }) => ({
      provenance: new Map<string, Provenance>(),
      recordId: revert.recordId,
      writes: fields.map(({ change, target }) => ({ target, value: change.before })),
    }));
    const reverted = new Map(reverts.map((revert) => [revert.recordId, revert.entryId]));
    const activityIds = await logAndAnnounce(
      scope,
      updatedEntries(updates, written).map((entry) => {
        const revertsId = reverted.get(entry.recordId);
        return revertsId === undefined ? entry : { ...entry, revertsId };
      }),
    );
    return { activityIds, records: lastRowsOf(scope, updates, written) };
  });

export const deleteRecords = (
  workspace: WorkspaceContext,
  input: { object: string; recordIds: readonly string[] },
) =>
  loggedWrite("delete", input.object, async (write) => {
    const scope = await openWrite(workspace, write);
    const key = keyOf(scope);
    assertCan(scope, scope.dto.canDelete, "deleted");
    for (const recordId of input.recordIds) {
      checkRecordId(scope, recordId);
    }
    const existing = await run(scope, () =>
      scope.handle.reader.getMany(scope.binding, [...new Set(input.recordIds)], key),
    );
    const recordIds = existing.flatMap((row) => (row.id ? [row.id] : []));
    if (recordIds.length === 0) {
      return { activityIds: [], deleted: 0 };
    }
    const removed = await run(scope, () => scope.handle.writer.delete(scope.binding, recordIds));
    const activityIds = await logAndAnnounce(
      scope,
      removed.recordIds.map((recordId) => ({ body: { kind: "record_deleted" }, recordId })),
    );
    return { activityIds, deleted: removed.count };
  });

/** Matches the label's text, so number and date labels match too ("2020" finds 2020-05-01). */
const searchColumnLabels = async (
  scope: RecordScope,
  labelColumn: string | null,
  query: string,
  limit: number,
): Promise<RecordSearchResult[]> => {
  let search: { columns: string[]; text: string } | null = null;
  if (query) {
    search = { columns: labelColumn ? [labelColumn] : searchColumnsOf(scope), text: query };
  }
  const page = await run(scope, () =>
    scope.handle.reader.list({
      cursor: null,
      filter: null,
      limit,
      now: new Date(),
      object: scope.binding,
      search,
      select: [...(scope.binding.primaryKey ?? []), ...(labelColumn ? [labelColumn] : [])],
      sorts: labelColumn ? [{ column: labelColumn, direction: "asc" }] : [],
      timeZone: DEFAULT_TIME_ZONE,
    }),
  );
  return page.rows.flatMap((row) => {
    if (!row.id) {
      return [];
    }
    const text = labelColumn ? labelText(row.values[labelColumn]) : null;
    return [{ id: row.id, label: text || row.id }];
  });
};

export const searchRecords = async (
  workspace: WorkspaceContext,
  input: { limit: number; object: string; query: string },
): Promise<{ results: RecordSearchResult[] }> => {
  const scope = await openScope(workspace, input.object);
  keyOf(scope);
  const { label } = scope;
  const query = input.query.trim();
  const labelColumn = label && hasLiveColumn(label) ? label.columnName : null;
  return { results: await searchColumnLabels(scope, labelColumn, query, input.limit) };
};

const inverseReferences = (organizationId: string, objectId: string) =>
  db
    .select()
    .from(attribute)
    .where(
      and(
        eq(attribute.organizationId, organizationId),
        eq(attribute.type, "record_reference"),
        sql`${attribute.config} -> 'reference' ->> 'targetObjectId' = ${objectId}`,
      ),
    )
    .limit(RELATED_REFERENCE_LIMIT);

export const relatedRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string },
): Promise<{ related: RelatedRecords[] }> => {
  const scope = await openScope(workspace, input.object);
  const [rows, references] = await Promise.all([
    lookUpRows(scope, [input.recordId], []),
    inverseReferences(workspace.organizationId, scope.object.id),
  ]);
  const record = rows.get(input.recordId);
  if (!record) {
    throw missingRecord(scope, input.recordId);
  }
  const liveColumns = new Set(scope.binding.columns.map((column) => column.column));
  // Each referencing object is opened once, however many of its attributes point here; this
  // object (its references to itself) is open already.
  const owners = new Map([[scope.object.id, Promise.resolve(scope)]]);
  const openOwner = (objectId: string) => {
    const opening = owners.get(objectId) ?? openScope(workspace, objectId);
    owners.set(objectId, opening);
    return opening;
  };
  const related = await Promise.all(
    references.map(async (reference): Promise<RelatedRecords | null> => {
      const mapping = reference.config.reference;
      if (
        mapping?.columns.length !== 1 ||
        !isKeyOf(scope, mapping.targetColumns) ||
        !mapping.targetColumns.every((column) => liveColumns.has(column))
      ) {
        return null;
      }
      const owner = await openOwner(reference.objectId);
      const owning = owner.byId.get(reference.id);
      if (!owning || !hasLiveColumn(owning)) {
        return null;
      }
      const requested = liveAttributes(owner.attributes);
      const [page, total] = await pageAndCount(
        owner,
        {
          filter: {
            conditions: [{ column: owning.columnName, operator: "eq", value: record.id }],
            join: "and",
          },
          now: new Date(),
          search: null,
          timeZone: DEFAULT_TIME_ZONE,
        },
        {
          cursor: null,
          limit: RELATED_ROW_LIMIT,
          select: selectColumns(owner, requested),
          sorts: sourceSortsOf(owner, []),
        },
      );
      return {
        attribute: toAttribute(owning, owner.dto),
        attributes: owner.attributes.map((row) => toAttribute(row, owner.dto)),
        object: owner.dto,
        rows: toRecordRows(owner, page.rows, requested),
        // A count that ran out of time: at least the rows shown.
        total: total?.count ?? page.rows.length,
      };
    }),
  );
  return { related: related.filter((group) => group !== null) };
};

/** Unlike a write's activity, the comment is the write: when it can't be saved, it fails. */
export const commentOnRecord = (
  workspace: WorkspaceContext,
  input: { message: string; object: string; recordId: string },
) =>
  loggedWrite("comment", input.object, async (write) => {
    const scope = await openWrite(workspace, write);
    checkRecordId(scope, input.recordId);
    const rows = await lookUpRows(scope, [input.recordId], []);
    const row = rows.get(input.recordId);
    if (!row) {
      throw missingRecord(scope, input.recordId);
    }
    const [entry] = await insertActivity(db, workspace, [
      {
        body: { kind: "comment", message: input.message },
        objectId: scope.object.id,
        recordId: row.id,
      },
    ]);
    if (!entry) {
      throw new Error("The comment's insert returned no row.");
    }
    return entry;
  });
