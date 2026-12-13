import { createHash, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { RecordChange } from "@repo/contract/activity/activity-schema";
import type { FilterVariant } from "@repo/contract/field/field-schema";
import { hasLiveColumn } from "@repo/contract/field/field-schema";
import type { FilterGroup, SortItem } from "@repo/contract/filter/filter-schema";
import type { SqlCondition } from "@repo/contract/filter/sql-condition";
import { isSqlCondition, sqlConditionProblem } from "@repo/contract/filter/sql-condition";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import {
  MAX_CREATE_RECORDS,
  referenceIdOf,
  RELATED_RECORD_LIMIT,
  SEARCHED_OBJECTS,
} from "@repo/contract/record/record-schema";
import type {
  CrmRecord,
  ListRecordsInput,
  ReferenceLabels,
  RelatedRecords,
} from "@repo/contract/record/record-schema";
import type { JsonValue, Provenance } from "@repo/contract/value/value-schema";
import { sameJson, valueText } from "@repo/contract/value/value-text";
import { and, asc, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { fields as fieldTable, objects } from "@repo/db/drizzle-schema";

import type { NewRecordActivity } from "../activity/activity-log.ts";
import { insertActivityRow, logActivity } from "../activity/activity-log.ts";
import { assertTablePresent, liveColumnOf, resyncAfterRefusal } from "../data-source/drift.ts";
import { openSource } from "../data-source/source-handle.ts";
import type { ColumnField } from "../errors.ts";
import {
  badRequest,
  badValue,
  databaseUnavailable,
  notFound,
  tableChanged,
  toClientError,
} from "../errors.ts";
import type { FieldRow } from "../field/field-dto.ts";
import { toField } from "../field/field-dto.ts";
import { parseFieldValue, registeredFieldType } from "../field/field-types.ts";
import type { WriteMode } from "../object/capabilities.ts";
import { assertCan, isSortable, tableName, valueWriteRefusal } from "../object/capabilities.ts";
import type { ObjectSchemaRows } from "../object/metadata.ts";
import {
  bindingOf,
  loadObjectSchema,
  loadObjectSchemas,
  resolveField,
  resolveFields,
  resolveKeyedFields,
  sameColumns,
} from "../object/metadata.ts";
import type { ObjectRow } from "../object/object-dto.ts";
import { toCrmObject } from "../object/object-dto.ts";
import { requireKey } from "../object/object-key.ts";
import { listObjects } from "../object/objects.ts";
import { isDatabaseUnavailable } from "../postgres/driver-error.ts";
import { DataSourceError } from "../postgres/errors.ts";
import type { SourceHandle } from "../postgres/handle.ts";
import { assertWritableRecordId, decodeRecordId } from "../postgres/record-id.ts";
import type {
  ListQuery,
  MatchedId,
  ObjectBinding,
  SourceFilter,
  SourceRow,
} from "../postgres/source.ts";
import type { UpdatedRows } from "../postgres/writer.ts";
import { viewConfigFor } from "../view/views.ts";
import type { ActingContext, WorkspaceContext } from "../workspace/workspace-context.ts";
import { assertConditionAllowed } from "./filter-operators.ts";
import { toStorableJson, toStorableProvenance } from "./storable-text.ts";
import type { WriteLogEntry } from "./write-failures.ts";
import { logWriteFailure, objectLogName } from "./write-failures.ts";

const RECORD_COUNT_CAP = 10_000;
const COUNT_TIMEOUT_MS = 5000;
const DEFAULT_LIMIT = 50;
const SEARCH_COLUMN_LIMIT = 20;
const RELATED_REFERENCE_LIMIT = 20;
const DEFAULT_TIME_ZONE = "UTC";
const SEARCHABLE_VARIANTS: ReadonlySet<FilterVariant> = new Set(["select", "text"]);

export interface OpenedObject {
  fieldOf: ColumnField;
  fields: FieldRow[];
  binding: ObjectBinding;
  byId: ReadonlyMap<string, FieldRow>;
  dto: CrmObject;
  handle: SourceHandle;
  label: FieldRow | null;
  object: ObjectRow;
  workspace: ActingContext;
}

const openFromRows: (
  workspace: ActingContext,
  arg1: ObjectSchemaRows,
) => Promise<OpenedObject> = async (
  workspace: ActingContext,
  { fields, dataSource: source, object }: ObjectSchemaRows,
) => {
  const byColumn = new Map(fields.map((row) => [row.sourceColumn, row]));
  const byId = new Map(fields.map((row) => [row.id, row]));

  return {
    fieldOf: (columnName) => byColumn.get(columnName) ?? null,
    fields,
    binding: bindingOf(object, fields),
    byId,
    dto: toCrmObject(object, source),
    handle: await openSource(source),
    label:
      object.labelFieldId !== null && object.labelFieldId !== ""
        ? (byId.get(object.labelFieldId) ?? null)
        : null,
    object,
    workspace,
  };
};

const openPresentFromRows = async (workspace: ActingContext, rows: ObjectSchemaRows) => {
  assertTablePresent(rows);

  return await openFromRows(workspace, rows);
};

/** Every record operation opens its object here: a gone table is refused before its source opens. */
export const openObject = async (workspace: ActingContext, ref: string) =>
  await openPresentFromRows(workspace, await loadObjectSchema(db, workspace.workspaceId, ref));

const loadObject = async (workspace: ActingContext, ref: string) =>
  await openFromRows(workspace, await loadObjectSchema(db, workspace.workspaceId, ref));

type OpenReached = (objectId: string) => Promise<OpenedObject>;

export const reachedObjects: (opened: OpenedObject) => OpenReached = (opened: OpenedObject) => {
  const openings = new Map([[opened.object.id, Promise.resolve(opened)]]);

  return async (objectId) => {
    const opening = openings.get(objectId) ?? loadObject(opened.workspace, objectId);
    openings.set(objectId, opening);

    return await opening;
  };
};

const checkRecordId = (opened: OpenedObject, recordId: string) => {
  try {
    decodeRecordId(recordId, requireKey(opened.object).length);
    assertWritableRecordId(recordId);
  } catch (error) {
    throw toClientError(error);
  }
};

export const definitionOf = (row: FieldRow) => {
  const definition = registeredFieldType(row.type);

  if (!definition) {
    throw badRequest(`${row.label} has an unknown type "${row.type}".`);
  }

  return definition;
};

const liveFields = (rows: readonly FieldRow[]) => rows.filter(hasLiveColumn);

export const requireField = (opened: OpenedObject, ref: string) =>
  resolveField(opened.object.labelPlural, opened.fields, ref);

const requestedFields = (opened: OpenedObject, refs: readonly string[] | undefined) => {
  if (!refs) {
    return liveFields(opened.fields);
  }

  const named = resolveFields(opened.object.labelPlural, opened.fields, refs);
  const { label } = opened;

  return liveFields(label && !named.includes(label) ? [...named, label] : named);
};

const selectColumns = (opened: OpenedObject, rows: readonly FieldRow[]) => [
  ...new Set([
    ...(opened.binding.keyColumns ?? []),
    ...liveFields(rows).map((row) => row.sourceColumn),
  ]),
];

const missingRecord = (opened: OpenedObject, recordId: string) =>
  notFound(`No ${opened.object.labelSingular.toLowerCase()} with id ${recordId}.`);

const recordErrorOf = (opened: OpenedObject, cause: unknown) => {
  if (!(cause instanceof DataSourceError)) {
    return cause;
  }

  if (cause.conflict) {
    const { id, repeated } = cause.conflict;

    return new ORPCError("CONFLICT", {
      cause,
      message: repeated
        ? `Two of the ${opened.object.labelPlural.toLowerCase()} name id ${id}.`
        : `A ${opened.object.labelSingular.toLowerCase()} with id ${id} already exists.`,
    });
  }

  return cause.missingRecordId === null ? cause : missingRecord(opened, cause.missingRecordId);
};

const clientErrorOf = (opened: OpenedObject, cause: unknown) =>
  toClientError(recordErrorOf(opened, cause), opened.fieldOf);

export const withRecordErrors = async <T>(opened: OpenedObject, work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    throw clientErrorOf(opened, error);
  }
};

const keylessIds = (rows: readonly SourceRow[], offset: number) => {
  const seen = new Set<string>();

  return rows.map((row, index) => {
    const hash = createHash("sha256").update(JSON.stringify(row.values)).digest("base64url");
    const base = `~${hash.slice(0, 16)}`;
    const repeated = seen.has(base);
    seen.add(base);

    return offset === 0 && !repeated ? base : `${base}.${offset + index}`;
  });
};

const toCrmRecords = (
  opened: OpenedObject,
  rows: readonly SourceRow[],
  requested: readonly FieldRow[],
  offset = 0,
) => {
  const ids =
    opened.binding.keyColumns === null ? keylessIds(rows, offset) : rows.map((row) => row.id ?? "");

  const live = liveFields(requested);

  return rows.map((row, index) => ({
    id: ids[index] ?? "",
    values: Object.fromEntries(
      live.map((target) => [target.id, row.values[target.sourceColumn] ?? null]),
    ),
  })) satisfies CrmRecord[];
};

const labelText = (value: JsonValue | undefined) => valueText(value) || null;

const isKeyOf = (opened: OpenedObject, columns: readonly string[] | undefined) =>
  columns !== undefined && sameColumns(opened.binding.keyColumns, columns);

type Labels = ReferenceLabels[string];

const labelsOf = async (target: OpenedObject, recordIds: readonly string[]) => {
  const labels: Labels = {};
  const { label } = target;

  if (!label || !hasLiveColumn(label) || target.binding.keyColumns === null) {
    return labels;
  }

  const rows = await withRecordErrors(
    target,
    async () =>
      await target.handle.reader.getMany(target.binding, [...recordIds], [label.sourceColumn]),
  );

  for (const row of rows) {
    const text = labelText(row.values[label.sourceColumn]);

    if (row.id !== null && row.id !== "" && text !== null && text !== "") {
      labels[row.id] = text;
    }
  }

  return labels;
};

const referencesByTarget = (requested: readonly FieldRow[]) => {
  const byTarget = new Map<string, FieldRow[]>();

  for (const target of requested) {
    const reference = target.type === "record_reference" ? target.config.reference : undefined;

    if (reference) {
      byTarget.set(reference.targetObjectId, [
        ...(byTarget.get(reference.targetObjectId) ?? []),
        target,
      ]);
    }
  }

  return byTarget;
};

const openReferenceTargets = (opened: OpenedObject, requested: readonly FieldRow[]) => {
  const open = reachedObjects(opened);
  void Promise.allSettled(
    [...referencesByTarget(requested).keys()].map(async (id) => await open(id)),
  );

  return open;
};

/** One batched lookup per target object; references not to its key are skipped. */
export const referenceLabelsOf = async (
  opened: OpenedObject,
  records: readonly CrmRecord[],
  requested: readonly FieldRow[],
  open: OpenReached = reachedObjects(opened),
) => {
  const valuesOf = (references: readonly FieldRow[]) =>
    new Set(
      records.flatMap((record) =>
        references.flatMap((reference) => referenceIdOf(record.values[reference.id]) ?? []),
      ),
    );

  const byTarget = referencesByTarget(requested);

  const labels = await Promise.all(
    [...byTarget].map<Promise<[string, Awaited<ReturnType<typeof labelsOf>>][]>>(
      async ([targetObjectId, references]) => {
        if (valuesOf(references).size === 0) {
          return [];
        }

        const target = await open(targetObjectId);

        const ids = valuesOf(
          references.filter((reference) =>
            isKeyOf(target, reference.config.reference?.targetColumns),
          ),
        );

        return ids.size > 0 ? [[targetObjectId, await labelsOf(target, [...ids])]] : [];
      },
    ),
  );

  return Object.fromEntries(labels.flat());
};

type FilterCondition = Exclude<FilterGroup["conditions"][number], SqlCondition>;

type SchemaRows = Pick<ObjectSchemaRows, "fields" | "object">;

const sourceConditionOf = (owner: SchemaRows, target: FieldRow, condition: FilterCondition) => {
  const column = liveColumnOf(owner, target);
  assertConditionAllowed(target, definitionOf(target).filterVariant, condition);

  return { column, operator: condition.operator, path: condition.path, value: condition.value };
};

const liveColumnNamed = (owner: SchemaRows, name: string) => {
  const row = owner.fields.find((candidate) => candidate.sourceColumn === name);

  if (!row) {
    throw tableChanged(
      `${tableName(owner.object)} has no column ${name}: a reference to it can't filter until a sync finds it again.`,
    );
  }

  return liveColumnOf(owner, row);
};

const relatedConditionOf = async (
  opened: OpenedObject,
  reference: FieldRow,
  condition: FilterCondition & { related: string },
  open: (objectId: string) => Promise<ObjectSchemaRows>,
) => {
  const link = reference.type === "record_reference" ? reference.config.reference : undefined;

  if (!link) {
    throw badRequest(`${reference.label} isn't a reference, so it has no related fields.`);
  }

  liveColumnOf(opened, reference);
  const rows = await open(link.targetObjectId);
  assertTablePresent(rows);

  if (rows.object.dataSourceId !== opened.object.dataSourceId) {
    throw badRequest(
      `${reference.label} points into another data source, so its fields can't filter ${opened.object.labelPlural.toLowerCase()}.`,
    );
  }

  const field = resolveField(rows.object.labelPlural, rows.fields, condition.related);

  return {
    condition: sourceConditionOf(rows, field, condition),
    on: link.columns.map((column, index) => ({
      column: liveColumnNamed(opened, column),
      target: liveColumnNamed(rows, link.targetColumns[index] ?? ""),
    })),
    target: bindingOf(rows.object, rows.fields),
  };
};

const sqlSourceConditionOf = (condition: SqlCondition) => {
  const problem = sqlConditionProblem(condition.sql);

  if (problem !== null) {
    throw badRequest(problem);
  }

  return { sql: condition.sql };
};

const sourceFilterOf = async (opened: OpenedObject, filter: FilterGroup | null) => {
  if (!filter || filter.conditions.length === 0) {
    return null;
  }

  const schemas = new Map<string, Promise<ObjectSchemaRows>>();

  const open = async (objectId: string) => {
    const opening =
      schemas.get(objectId) ?? loadObjectSchema(db, opened.workspace.workspaceId, objectId);

    schemas.set(objectId, opening);

    return await opening;
  };

  const conditions = await Promise.all(
    filter.conditions.map(async (condition) => {
      if (isSqlCondition(condition)) {
        return sqlSourceConditionOf(condition);
      }

      const target = requireField(opened, condition.field);
      const { related } = condition;

      return related === undefined
        ? sourceConditionOf(opened, target, condition)
        : await relatedConditionOf(opened, target, { ...condition, related }, open);
    }),
  );

  return { conditions, join: filter.join } satisfies SourceFilter;
};

const sourceSortsOf = (opened: OpenedObject, sorts: readonly SortItem[]) =>
  sorts.map((sort) => {
    const target = requireField(opened, sort.field);
    const column = liveColumnOf(opened, target);

    if (!isSortable(target)) {
      throw badRequest(
        `${target.label} can't be sorted: ${definitionOf(target).label} fields don't sort.`,
      );
    }

    return { column, direction: sort.direction };
  });

const searchColumnsOf = (opened: OpenedObject) =>
  liveFields(opened.fields)
    .filter((row) => !row.isArray && SEARCHABLE_VARIANTS.has(definitionOf(row).filterVariant))
    .slice(0, SEARCH_COLUMN_LIMIT)
    .map((row) => row.sourceColumn);

type RowsQuery = Pick<ListQuery, "filter" | "now" | "search" | "timeZone">;

type PageQuery = Pick<ListQuery, "cursor" | "limit" | "select" | "sorts">;

const rowsQueryOf = (
  opened: OpenedObject,
  filter: SourceFilter | null,
  input: { search?: string; timeZone?: string },
) => {
  const searchText = (input.search ?? "").trim();

  return {
    filter,
    now: new Date(),
    search: searchText ? { columns: searchColumnsOf(opened), text: searchText } : null,
    timeZone: input.timeZone ?? DEFAULT_TIME_ZONE,
  };
};

const pageOf = async (opened: OpenedObject, query: RowsQuery, page: PageQuery) =>
  await withRecordErrors(
    opened,
    async () => await opened.handle.reader.list({ ...query, ...page, object: opened.binding }),
  );

const countOrNone = async (opened: OpenedObject, query: RowsQuery) => {
  try {
    return await opened.handle.reader.count(
      { ...query, object: opened.binding },
      { cap: RECORD_COUNT_CAP, timeoutMs: COUNT_TIMEOUT_MS },
    );
  } catch (error) {
    if (error instanceof DataSourceError && error.code === "timeout") {
      return null;
    }

    throw clientErrorOf(opened, error);
  }
};

const pageAndCount = async (opened: OpenedObject, query: RowsQuery, page: PageQuery) =>
  await Promise.all([pageOf(opened, query, page), countOrNone(opened, query)]);

type ListRecordsOptions = Omit<ListRecordsInput, "limit"> & { limit?: number };

const groupConditionOf = (opened: OpenedObject, group: NonNullable<ListRecordsInput["group"]>) => {
  const target = requireField(opened, group.field);

  if (definitionOf(target).filterVariant !== "select") {
    throw badRequest(`group takes a select field; ${target.label} isn't one.`);
  }

  const values = (target.config.options ?? []).map((option) => option.value);
  let condition: FilterGroup["conditions"][number];

  if (group.value !== null) {
    condition = { field: target.id, operator: "eq", value: group.value };
  } else if (values.length === 0) {
    condition = { field: target.id, operator: "isEmpty", value: "" };
  } else {
    condition = { field: target.id, operator: "notInArray", value: values };
  }

  return { conditions: [condition], join: "and" } satisfies FilterGroup;
};

const bothFilters = (first: SourceFilter | null, second: SourceFilter | null) =>
  first && second ? { conditions: [first, second], join: "and" as const } : (first ?? second);

type Selection = Pick<
  ListRecordsInput,
  "filter" | "dateRange" | "object" | "search" | "timeZone" | "viewId"
>;

/** The same selection drives pages and measures. A caller's filter replaces the view's; a date range only restricts it. */
export const selectRecords = async (workspace: ActingContext, input: Selection) => {
  const opened = await openObject(workspace, input.object);

  const view =
    input.viewId !== undefined && input.viewId !== ""
      ? await viewConfigFor(workspace, input.viewId, opened.object.id, opened.fields)
      : null;

  let filter: SourceFilter | null = await sourceFilterOf(
    opened,
    input.filter ?? view?.filter ?? null,
  );

  if (input.dateRange) {
    const { field, from, to } = input.dateRange;
    const target = requireField(opened, field);

    if (definitionOf(target).filterVariant !== "date") {
      throw badRequest("Choose a date or timestamp for the date range.");
    }

    filter = bothFilters(
      filter,
      await sourceFilterOf(opened, {
        conditions: [{ field: target.id, operator: "isBetween", value: [from, to] }],
        join: "and",
      }),
    );
  }

  return { opened, query: rowsQueryOf(opened, filter, input), sorts: view?.sorts ?? [] };
};

export const listRecords = async (workspace: ActingContext, input: ListRecordsOptions) => {
  const { opened, query, sorts } = await selectRecords(workspace, input);
  const requested = requestedFields(opened, input.fields);
  const targets = openReferenceTargets(opened, requested);

  if (input.group) {
    query.filter = bothFilters(
      query.filter,
      await sourceFilterOf(opened, groupConditionOf(opened, input.group)),
    );
  }

  const pageQuery = {
    cursor: input.cursor ?? null,
    limit: input.limit ?? DEFAULT_LIMIT,
    select: selectColumns(opened, requested),
    sorts: sourceSortsOf(opened, input.sorts ?? sorts),
  };

  const [page, total] =
    input.cursor === undefined
      ? await pageAndCount(opened, query, pageQuery)
      : [await pageOf(opened, query, pageQuery), null];

  const records = toCrmRecords(opened, page.rows, requested, page.offset);

  return {
    nextCursor: page.nextCursor,
    records,
    referenceLabels: await referenceLabelsOf(opened, records, requested, targets),
    total,
  };
};

type StoredRow = SourceRow & { id: string };

const addMatches = (rows: Map<string, StoredRow>, matches: readonly MatchedId[]) => {
  for (const { requested, row } of matches) {
    if (row.id !== null && row.id !== "" && !rows.has(requested)) {
      rows.set(requested, { ...row, id: row.id });
    }
  }

  return rows;
};

export const lookUpRows = async (
  opened: OpenedObject,
  recordIds: readonly string[],
  select: readonly string[],
) => {
  const unique = [...new Set(recordIds)];
  const found = new Map<string, StoredRow>();

  if (unique.length === 0) {
    return found;
  }

  requireKey(opened.object);

  const rows = await withRecordErrors(
    opened,
    async () => await opened.handle.reader.getMany(opened.binding, unique, [...select]),
  );

  const byCanonical = new Map(
    rows.flatMap((row) => (row.id !== null && row.id !== "" ? [[row.id, row]] : [])),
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

  const matches = await withRecordErrors(
    opened,
    async () => await opened.handle.reader.matchIds(opened.binding, unmatched, [...select]),
  );

  return addMatches(found, matches);
};

const requireRows = async (
  opened: OpenedObject,
  recordIds: readonly string[],
  select: readonly string[],
) => {
  const rows = await lookUpRows(opened, recordIds, select);

  return (recordId: string) => {
    const row = rows.get(recordId);

    if (!row) {
      throw missingRecord(opened, recordId);
    }

    return row;
  };
};

export const getRecord = async (
  workspace: WorkspaceContext,
  input: { fields?: readonly string[]; object: string; recordId: string },
) => {
  const opened = await openObject(workspace, input.object);
  const requested = requestedFields(opened, input.fields);
  const targets = openReferenceTargets(opened, requested);
  const rows = await lookUpRows(opened, [input.recordId], selectColumns(opened, requested));
  const [record] = toCrmRecords(opened, [...rows.values()], requested);

  if (!record) {
    throw missingRecord(opened, input.recordId);
  }

  return { record, referenceLabels: await referenceLabelsOf(opened, [record], requested, targets) };
};

/**
 * What a change to `recordIds` would hit: each record's label (its id when it has none), and the
 * ids no record has.
 */
export const recordsNamed = async (
  workspace: WorkspaceContext,
  input: { object: string; recordIds: readonly string[] },
) => {
  const opened = await openObject(workspace, input.object);

  for (const recordId of input.recordIds) {
    checkRecordId(opened, recordId);
  }

  const { label } = opened;
  const labelColumn = label && hasLiveColumn(label) ? label.sourceColumn : null;

  const rows = await lookUpRows(
    opened,
    input.recordIds,
    labelColumn !== null && labelColumn !== "" ? [labelColumn] : [],
  );

  const unique = [...new Set(input.recordIds)];

  return {
    labels: unique.flatMap((recordId) => {
      const row = rows.get(recordId);

      if (!row) {
        return [];
      }

      return [(labelColumn === null ? null : labelText(row.values[labelColumn])) ?? row.id];
    }),
    missing: unique.filter((recordId) => !rows.has(recordId)),
  };
};

export interface ValueWrite {
  target: FieldRow;
  value: JsonValue;
}

export const columnValues = (writes: readonly ValueWrite[]) =>
  Object.fromEntries(writes.map(({ target, value }) => [target.sourceColumn, value]));

export const parseValues = (
  opened: OpenedObject,
  values: Readonly<Record<string, JsonValue>>,
  mode: WriteMode,
) =>
  resolveKeyedFields(opened.object.labelPlural, opened.fields, values).map(
    ({ field: target, value: raw }) => {
      liveColumnOf(opened, target);
      const refusal = valueWriteRefusal(target, opened.object, mode);

      if (refusal !== null) {
        throw badValue(target, refusal);
      }

      return { target, value: parseFieldValue(definitionOf(target), target, raw) };
    },
  );

const provenanceOf = (
  opened: OpenedObject,
  writes: readonly ValueWrite[],
  provenance: Readonly<Record<string, Provenance>> | undefined,
) => {
  const written = new Set(writes.map(({ target }) => target.id));

  const named = resolveKeyedFields(opened.object.labelPlural, opened.fields, provenance ?? {});

  return new Map(
    named.map(({ field: target, value }) => {
      if (!written.has(target.id)) {
        throw badValue(
          target,
          `The update names provenance for ${target.label} but doesn't write it: provenance describes a value written.`,
        );
      }

      return [target.id, toStorableProvenance(value)];
    }),
  ) satisfies Map<string, Provenance>;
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

export const loggedWrite = async <T>(
  kind: WriteLogEntry["kind"],
  workspace: WorkspaceContext,
  object: string,
  work: (opened: OpenedObject) => Promise<T>,
) => {
  const write: WriteLogEntry = { id: randomUUID(), kind, object };

  try {
    const opened = await openObject(workspace, object);
    write.object = objectLogName(opened.object);

    return await withRecordErrors(opened, async () => await work(opened));
  } catch (error) {
    const failure = writeFailureOf(write, error);
    logWriteFailure(write, failure);
    throw failure;
  }
};

/** From the COMMIT on the call never fails, since a retry would create the records twice. */
export const createRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; records: readonly { values: Readonly<Record<string, JsonValue>> }[] },
) =>
  await loggedWrite("create", workspace, input.object, async (opened) => {
    if (input.records.length === 0 || input.records.length > MAX_CREATE_RECORDS) {
      throw badRequest(`Create between 1 and ${MAX_CREATE_RECORDS} records at once.`);
    }

    assertCan(opened.dto, "create");
    const writes = input.records.map((record) => parseValues(opened, record.values, "create"));

    const inserted = await withRecordErrors(
      opened,
      async () => await opened.handle.writer.insert(opened.binding, writes.map(columnValues)),
    );

    const created = inserted.flatMap((row, index) =>
      row.id === null ? [] : [{ id: row.id, values: row.values, writes: writes[index] ?? [] }],
    );

    const activityIds = await logActivity(
      opened.workspace,
      opened.object,
      created.map(({ id, values, writes: written }) => ({
        body: {
          changes: written.map(({ target }) => ({
            after: toStorableJson(values[target.sourceColumn] ?? null),
            fieldId: target.id,
          })),
          kind: "record_created",
        },
        recordId: id,
      })),
    );

    return { activityIds, records: toCrmRecords(opened, inserted, opened.fields) };
  });

/** Checks no scope: whether an id exists is record data, so callers hold the read scope first. */
export const canonicalRecordIds = async (
  workspace: WorkspaceContext,
  object: string,
  recordIds: readonly string[],
) => {
  const opened = await openObject(workspace, object);

  for (const recordId of recordIds) {
    checkRecordId(opened, recordId);
  }

  const rowOf = await requireRows(opened, recordIds, []);

  return [...new Set(recordIds.map((recordId) => rowOf(recordId).id))];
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

export const updatedEntries = (updates: readonly CanonicalUpdate[], written: UpdatedRows) => {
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
        column: target.sourceColumn,
        provenance: update.provenance.get(target.id),
      });
    }

    byRecord.set(update.recordId, entry);
  }

  return [...byRecord].flatMap(([recordId, { after, fields }]) => {
    const changes = [...fields].flatMap(([fieldId, { column, provenance }]) => {
      const change = {
        after: toStorableJson(after?.values[column] ?? null),
        fieldId,
        before: toStorableJson(written.before.get(recordId)?.values[column] ?? null),
      };

      if (provenance) {
        return [{ ...change, provenance }];
      }

      return sameJson(change.before, change.after) ? [] : [change];
    });

    return (
      changes.length > 0 ? [{ body: { changes, kind: "record_updated" }, recordId }] : []
    ) satisfies NewRecordActivity[];
  });
};

const lastRowsOf = (
  opened: OpenedObject,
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

  return toCrmRecords(
    opened,
    updates.flatMap((update) => {
      const row = last.get(update.recordId);

      return row ? [row] : [];
    }),
    opened.fields,
  );
};

export const updateRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; records: readonly RecordUpdate[] },
) =>
  await loggedWrite("update", workspace, input.object, async (opened) => {
    const planned = input.records.map((update) => {
      checkRecordId(opened, update.recordId);
      const writes = parseValues(opened, update.values, "update");

      return {
        provenance: provenanceOf(opened, writes, update.provenance),
        recordId: update.recordId,
        writes,
      };
    });

    const writing = planned.some((update) => update.writes.length > 0);

    if (writing) {
      assertCan(opened.dto, "update");
    }

    if (!writing) {
      const rowOf = await requireRows(
        opened,
        planned.map((update) => update.recordId),
        selectColumns(opened, opened.fields),
      );

      return {
        activityIds: [],
        records: toCrmRecords(
          opened,
          planned.map((update) => rowOf(update.recordId)),
          opened.fields,
        ),
      };
    }

    const written = await withRecordErrors(
      opened,
      async () =>
        await opened.handle.writer.update(
          opened.binding,
          planned.map((update) => ({
            recordId: update.recordId,
            values: columnValues(update.writes),
          })),
        ),
    );

    const canonical = planned.map(
      (update, index) =>
        ({
          ...update,
          recordId: written.recordIds[index] ?? update.recordId,
        }) satisfies CanonicalUpdate,
    );

    const activityIds = await logActivity(
      opened.workspace,
      opened.object,
      updatedEntries(canonical, written),
    );

    return { activityIds, records: lastRowsOf(opened, canonical, written) };
  });

export interface RecordRevert {
  changes: readonly RecordChange[];
  entryId: string;
  recordId: string;
}

const revertedFields = (opened: OpenedObject, changes: readonly RecordChange[]) =>
  changes.map((change) => {
    const target = opened.byId.get(change.fieldId);

    if (!target || !hasLiveColumn(target)) {
      throw badRequest(
        `A field this change wrote is gone from ${opened.object.labelPlural}, so it can't be undone.`,
      );
    }

    const refusal = valueWriteRefusal(target, opened.object, "update");

    if (refusal !== null) {
      throw badValue(target, refusal);
    }

    return { change, target };
  });

export const revertRecordUpdates = async (
  workspace: WorkspaceContext,
  objectId: string,
  reverts: readonly RecordRevert[],
) =>
  await loggedWrite("update", workspace, objectId, async (opened) => {
    assertCan(opened.dto, "update");

    const planned = reverts.map((revert) => ({
      fields: revertedFields(opened, revert.changes),
      revert,
    }));

    const written = await withRecordErrors(
      opened,
      async () =>
        await opened.handle.writer.update(
          opened.binding,
          planned.map(({ fields, revert }) => ({
            expect: Object.fromEntries(
              fields.map(({ change, target }) => [target.sourceColumn, change.after]),
            ),
            recordId: revert.recordId,
            values: Object.fromEntries(
              fields.map(({ change, target }) => [target.sourceColumn, change.before]),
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

    const activityIds = await logActivity(
      opened.workspace,
      opened.object,
      updatedEntries(updates, written).map((entry) => {
        const revertsActivityId = reverted.get(entry.recordId);

        return revertsActivityId === undefined ? entry : { ...entry, revertsActivityId };
      }),
    );

    return { activityIds, records: lastRowsOf(opened, updates, written) };
  });

export const deleteRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordIds: readonly string[] },
) =>
  await loggedWrite("delete", workspace, input.object, async (opened) => {
    assertCan(opened.dto, "delete");
    requireKey(opened.object);

    for (const recordId of input.recordIds) {
      checkRecordId(opened, recordId);
    }

    const removed = await withRecordErrors(
      opened,
      async () => await opened.handle.writer.delete(opened.binding, [...new Set(input.recordIds)]),
    );

    const activityIds = await logActivity(
      opened.workspace,
      opened.object,
      removed.recordIds.map((recordId) => ({ body: { kind: "record_deleted" }, recordId })),
    );

    return { activityIds, deleted: removed.count };
  });

const searchObject = async (opened: OpenedObject, query: string, limit: number) => {
  requireKey(opened.object);
  const { label } = opened;
  const labelColumn = label && hasLiveColumn(label) ? label.sourceColumn : null;

  const search = query
    ? {
        columns:
          labelColumn !== null && labelColumn !== "" ? [labelColumn] : searchColumnsOf(opened),
        text: query,
      }
    : null;

  const page = await pageOf(
    opened,
    { ...rowsQueryOf(opened, null, {}), search },
    {
      cursor: null,
      limit,
      select: selectColumns(opened, label ? [label] : []),
      sorts:
        labelColumn !== null && labelColumn !== ""
          ? [{ column: labelColumn, direction: "asc" }]
          : [],
    },
  );

  return page.rows.flatMap((row) => {
    if (row.id === null || row.id === "") {
      return [];
    }

    const text =
      labelColumn !== null && labelColumn !== "" ? labelText(row.values[labelColumn]) : null;

    return [
      {
        id: row.id,
        label: text === null || text === "" ? row.id : text,
        object: opened.object.slug,
      },
    ];
  });
};

/**
 * `limit` is per object. One that names none searches the first listed ones with a key; an object
 * whose search fails (its source down, its table gone but not yet flagged) is named in `skipped`
 * instead of failing the others.
 */
export const searchRecords = async (
  workspace: WorkspaceContext,
  input: { limit: number; object?: string; query: string },
) => {
  const query = input.query.trim();

  if (input.object !== undefined && input.object !== "") {
    const opened = await openObject(workspace, input.object);

    return { results: await searchObject(opened, query, input.limit) };
  }

  const { objects: listed } = await listObjects(workspace);

  const searched = await loadObjectSchemas(
    db,
    workspace.workspaceId,
    listed
      .filter((object) => isListed(object) && object.keyColumns !== null)
      .slice(0, SEARCHED_OBJECTS)
      .map((object) => object.id),
  );

  const settled = await Promise.allSettled(
    searched.map(
      async (rows) =>
        await searchObject(await openPresentFromRows(workspace, rows), query, input.limit),
    ),
  );

  const results = settled.flatMap((found) => (found.status === "fulfilled" ? found.value : []));

  const skipped = searched
    .filter((_, index) => settled[index]?.status === "rejected")
    .map((rows) => rows.object.slug);

  const failures: unknown[] = [];

  for (const found of settled) {
    if (found.status === "rejected") {
      failures.push(found.reason);
    }
  }

  await resyncAfterRefusal(workspace.workspaceId, failures);

  return skipped.length > 0 ? { results, skipped } : { results };
};

const inverseReferences = async (workspaceId: string, objectId: string) => {
  const rows = await db
    .select({ field: fieldTable })
    .from(fieldTable)
    .innerJoin(
      objects,
      and(eq(objects.workspaceId, fieldTable.workspaceId), eq(objects.id, fieldTable.objectId)),
    )
    .where(
      and(
        eq(fieldTable.workspaceId, workspaceId),
        eq(fieldTable.type, "record_reference"),
        eq(fieldTable.missing, false),
        eq(objects.missing, false),
        sql`${fieldTable.config} -> 'reference' ->> 'targetObjectId' = ${objectId}`,
      ),
    )
    .orderBy(
      asc(objects.position),
      asc(objects.createdAt),
      asc(fieldTable.position),
      asc(fieldTable.createdAt),
    )
    .limit(RELATED_REFERENCE_LIMIT);

  return rows.map((row) => row.field);
};

export const relatedRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string },
) => {
  const opened = await openObject(workspace, input.object);

  const [rowOf, references] = await Promise.all([
    requireRows(opened, [input.recordId], []),
    inverseReferences(workspace.workspaceId, opened.object.id),
  ]);

  const record = rowOf(input.recordId);
  const liveColumns = new Set(opened.binding.columns.map((column) => column.column));
  const openOwner = reachedObjects(opened);

  const related = await Promise.all(
    references.map(async (reference) => {
      const mapping = reference.config.reference;

      if (
        mapping?.columns.length !== 1 ||
        !isKeyOf(opened, mapping.targetColumns) ||
        !mapping.targetColumns.every((column) => liveColumns.has(column))
      ) {
        return null;
      }

      const owner = await openOwner(reference.objectId);
      const owning = owner.byId.get(reference.id);

      if (!owning || !hasLiveColumn(owning)) {
        return null;
      }

      const requested = liveFields(owner.fields);

      const filter: SourceFilter = {
        conditions: [{ column: owning.sourceColumn, operator: "eq", value: record.id }],
        join: "and",
      };

      const [page, total] = await pageAndCount(owner, rowsQueryOf(owner, filter, {}), {
        cursor: null,
        limit: RELATED_RECORD_LIMIT,
        select: selectColumns(owner, requested),
        sorts: [],
      });

      return {
        field: toField(owning, owner.dto),
        fields: owner.fields.map((row) => toField(row, owner.dto)),
        object: owner.dto,
        records: toCrmRecords(owner, page.rows, requested),
        total: total ?? {
          count: page.rows.length,
          kind: page.nextCursor === null ? "exact" : "at_least",
        },
      } satisfies RelatedRecords | null;
    }),
  );

  return { related: related.filter((group) => group !== null) };
};

/** Unlike a write's activity, the note is the write: when it can't be saved, it fails. */
export const addRecordNote = async (
  workspace: WorkspaceContext,
  input: { message: string; object: string; recordId: string },
) =>
  await loggedWrite("note", workspace, input.object, async (opened) => {
    checkRecordId(opened, input.recordId);
    const rowOf = await requireRows(opened, [input.recordId], []);

    return {
      objectLabel: opened.object.labelSingular,
      row: await insertActivityRow(db, workspace, {
        body: { kind: "note_added", message: input.message },
        objectId: opened.object.id,
        recordId: rowOf(input.recordId).id,
      }),
    };
  });
