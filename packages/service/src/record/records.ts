import { createHash, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { RecordChange } from "@repo/contract/activity/activity-schema";
import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import { hasLiveColumn } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { SqlCondition } from "@repo/contract/crm/sql-condition";
import { isSqlCondition, sqlConditionProblem } from "@repo/contract/crm/sql-condition";
import type { JsonValue, Provenance, RecordRow } from "@repo/contract/crm/value-schema";
import { sameJson, valueText } from "@repo/contract/crm/value-text";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { isListed } from "@repo/contract/object/object-schema";
import {
  MAX_CREATE_RECORDS,
  referenceIdOf,
  RELATED_ROW_LIMIT,
  SEARCHED_OBJECTS,
} from "@repo/contract/record/record-schema";
import type {
  ListRecordsInput,
  ReferenceLabels,
  RelatedRecords,
} from "@repo/contract/record/record-schema";
import { and, asc, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, crmObject } from "@repo/db/drizzle-schema";

import { DataSourceError } from "../postgres/errors";
import type { SourceHandle } from "../postgres/handle";
import { isDatabaseUnavailable } from "../postgres/driver-error";
import type { UpdatedRows } from "../postgres/writer";
import { assertWritableRecordId, decodeRecordId } from "../postgres/record-id";
import type {
  ListQuery,
  MatchedId,
  ObjectBinding,
  SourceFilter,
  SourceRow,
} from "../postgres/source";
import type { ActingContext, WorkspaceContext } from "../workspace/workspace-context";
import type { NewRecordActivity } from "../activity/activity-log";
import { insertActivityRow, recordActivity } from "../activity/activity-log";
import type { WriteMode } from "../crm/capabilities";
import { assertCan, isSortable, tableName, valueWriteRefusal } from "../crm/capabilities";
import { assertTablePresent, liveColumnOf, resyncAfterRefusal } from "../data-source/drift";
import type { AttributeRow, ObjectRow } from "../crm/dto";
import { toAttribute, toCrmObject } from "../crm/dto";
import type { ColumnAttribute } from "../crm/errors";
import {
  badRequest,
  badValue,
  databaseUnavailable,
  notFound,
  tableChanged,
  toClientError,
} from "../crm/errors";
import { parseFieldValue, registeredFieldType } from "../crm/field-types";
import { assertConditionAllowed } from "./filter-operators";
import type { ObjectSchemaRows } from "../crm/metadata";
import {
  bindingOf,
  loadObjectSchema,
  loadObjectSchemas,
  resolveAttribute,
  resolveAttributes,
  resolveKeyedAttributes,
  sameColumns,
} from "../crm/metadata";
import { requireKey } from "../object/object-key";
import { listObjects } from "../object/objects";
import { openSource } from "../data-source/sources";
import { toStorableJson, toStorableProvenance } from "../crm/storable-text";
import { viewConfigFor } from "../view/views";
import type { WriteLogEntry } from "../crm/write-failures";
import { logWriteFailure, objectLogName } from "../crm/write-failures";

const RECORD_COUNT_CAP = 10_000;
const COUNT_TIMEOUT_MS = 5000;
const DEFAULT_LIMIT = 50;
const SEARCH_COLUMN_LIMIT = 20;
const RELATED_REFERENCE_LIMIT = 20;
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
  workspace: ActingContext;
}

const scopeOf: (workspace: ActingContext, arg1: ObjectSchemaRows) => Promise<RecordScope> = async (
  workspace: ActingContext,
  { attributes, dataSource: source, object }: ObjectSchemaRows,
) => {
  const byColumn = new Map(attributes.map((row) => [row.columnName, row]));
  const byId = new Map(attributes.map((row) => [row.id, row]));

  return {
    attributeOf: (columnName) => byColumn.get(columnName) ?? null,
    attributes,
    binding: bindingOf(object, attributes),
    byId,
    dto: toCrmObject(object, source),
    handle: await openSource(source),
    label: object.labelAttributeId ? (byId.get(object.labelAttributeId) ?? null) : null,
    object,
    workspace,
  };
};

const presentScope = async (workspace: ActingContext, rows: ObjectSchemaRows) => {
  assertTablePresent(rows);

  return await scopeOf(workspace, rows);
};

/** Every record operation opens its object here: a gone table is refused before its source opens. */
export const openScope = async (workspace: ActingContext, ref: string) =>
  await presentScope(workspace, await loadObjectSchema(db, workspace.organizationId, ref));

const loadScope = async (workspace: ActingContext, ref: string) =>
  await scopeOf(workspace, await loadObjectSchema(db, workspace.organizationId, ref));

type OpenReached = (objectId: string) => Promise<RecordScope>;

const reachedScopes: (scope: RecordScope) => OpenReached = (scope: RecordScope) => {
  const opened = new Map([[scope.object.id, Promise.resolve(scope)]]);

  return (objectId) => {
    const opening = opened.get(objectId) ?? loadScope(scope.workspace, objectId);
    opened.set(objectId, opening);

    return opening;
  };
};

const checkRecordId = (scope: RecordScope, recordId: string) => {
  try {
    decodeRecordId(recordId, requireKey(scope.object).length);
    assertWritableRecordId(recordId);
  } catch (error) {
    throw toClientError(error);
  }
};

export const definitionOf = (row: AttributeRow) => {
  const definition = registeredFieldType(row.type);

  if (!definition) {
    throw badRequest(`${row.label} has an unknown type "${row.type}".`);
  }

  return definition;
};

const liveAttributes = (rows: readonly AttributeRow[]) => rows.filter(hasLiveColumn);

export const requireAttribute = (scope: RecordScope, ref: string) =>
  resolveAttribute(scope.object.labelPlural, scope.attributes, ref);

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

const missingRecord = (scope: RecordScope, recordId: string) =>
  notFound(`No ${scope.object.labelSingular.toLowerCase()} with id ${recordId}.`);

const recordErrorOf = (scope: RecordScope, cause: unknown) => {
  if (!(cause instanceof DataSourceError)) {
    return cause;
  }

  if (cause.conflict) {
    const { id, repeated } = cause.conflict;

    return new ORPCError("CONFLICT", {
      cause,
      message: repeated
        ? `Two of the ${scope.object.labelPlural.toLowerCase()} name id ${id}.`
        : `A ${scope.object.labelSingular.toLowerCase()} with id ${id} already exists.`,
    });
  }

  return cause.missingRecordId === null ? cause : missingRecord(scope, cause.missingRecordId);
};

const clientErrorOf = (scope: RecordScope, cause: unknown) =>
  toClientError(recordErrorOf(scope, cause), scope.attributeOf);

export const run = async <T>(scope: RecordScope, work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    throw clientErrorOf(scope, error);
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

const toRecordRows = (
  scope: RecordScope,
  rows: readonly SourceRow[],
  requested: readonly AttributeRow[],
  offset = 0,
) => {
  const ids =
    scope.binding.primaryKey === null ? keylessIds(rows, offset) : rows.map((row) => row.id ?? "");

  const live = liveAttributes(requested);

  return rows.map((row, index) => ({
    id: ids[index] ?? "",
    values: Object.fromEntries(
      live.map((target) => [target.id, row.values[target.columnName] ?? null]),
    ),
  })) satisfies RecordRow[];
};

const labelText = (value: JsonValue | undefined) => valueText(value) || null;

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

const referencesByTarget = (requested: readonly AttributeRow[]) => {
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

  return byTarget;
};

const openReferenceTargets = (scope: RecordScope, requested: readonly AttributeRow[]) => {
  const open = reachedScopes(scope);
  void Promise.allSettled([...referencesByTarget(requested).keys()].map((id) => open(id)));

  return open;
};

/** One batched lookup per target object; references not to its key are skipped. */
export const referenceLabelsOf = async (
  scope: RecordScope,
  rows: readonly RecordRow[],
  requested: readonly AttributeRow[],
  open: OpenReached = reachedScopes(scope),
) => {
  const valuesOf = (references: readonly AttributeRow[]) =>
    new Set(
      rows.flatMap((row) =>
        references.flatMap((reference) => referenceIdOf(row.values[reference.id]) ?? []),
      ),
    );

  const byTarget = referencesByTarget(requested);

  const labels = await Promise.all(
    [...byTarget].map(async ([targetObjectId, references]) => {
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
    }),
  );

  return Object.fromEntries(labels.flat());
};

type FilterCondition = Exclude<FilterGroup["conditions"][number], SqlCondition>;

type SchemaRows = Pick<ObjectSchemaRows, "attributes" | "object">;

const sourceConditionOf = (owner: SchemaRows, target: AttributeRow, condition: FilterCondition) => {
  const column = liveColumnOf(owner, target);
  assertConditionAllowed(target, definitionOf(target).filterVariant, condition);

  return { column, operator: condition.operator, path: condition.path, value: condition.value };
};

const liveColumnNamed = (owner: SchemaRows, name: string) => {
  const row = owner.attributes.find((candidate) => candidate.columnName === name);

  if (!row) {
    throw tableChanged(
      `${tableName(owner.object)} has no column ${name}: a reference to it can't filter until a sync finds it again.`,
    );
  }

  return liveColumnOf(owner, row);
};

const relatedConditionOf = async (
  scope: RecordScope,
  reference: AttributeRow,
  condition: FilterCondition & { related: string },
  open: (objectId: string) => Promise<ObjectSchemaRows>,
) => {
  const link = reference.type === "record_reference" ? reference.config.reference : undefined;

  if (!link) {
    throw badRequest(`${reference.label} isn't a reference, so it has no related fields.`);
  }

  liveColumnOf(scope, reference);
  const rows = await open(link.targetObjectId);
  assertTablePresent(rows);

  if (rows.object.dataSourceId !== scope.object.dataSourceId) {
    throw badRequest(
      `${reference.label} points into another data source, so its fields can't filter ${scope.object.labelPlural.toLowerCase()}.`,
    );
  }

  const field = resolveAttribute(rows.object.labelPlural, rows.attributes, condition.related);

  return {
    condition: sourceConditionOf(rows, field, condition),
    on: link.columns.map((column, index) => ({
      column: liveColumnNamed(scope, column),
      target: liveColumnNamed(rows, link.targetColumns[index] ?? ""),
    })),
    target: bindingOf(rows.object, rows.attributes),
  };
};

const sqlSourceConditionOf = (condition: SqlCondition) => {
  const problem = sqlConditionProblem(condition.sql);

  if (problem !== null) {
    throw badRequest(problem);
  }

  return { sql: condition.sql };
};

/** A condition on a reference's `related` field opens that object's fields once per call. */
export const sourceFilterOf = async (scope: RecordScope, filter: FilterGroup | null) => {
  if (!filter || filter.conditions.length === 0) {
    return null;
  }

  const opened = new Map<string, Promise<ObjectSchemaRows>>();

  const open = (objectId: string) => {
    const opening =
      opened.get(objectId) ?? loadObjectSchema(db, scope.workspace.organizationId, objectId);

    opened.set(objectId, opening);

    return opening;
  };

  const conditions = await Promise.all(
    filter.conditions.map(async (condition) => {
      if (isSqlCondition(condition)) {
        return sqlSourceConditionOf(condition);
      }

      const target = requireAttribute(scope, condition.attributeId);
      const { related } = condition;

      return related === undefined
        ? sourceConditionOf(scope, target, condition)
        : await relatedConditionOf(scope, target, { ...condition, related }, open);
    }),
  );

  return { conditions, join: filter.join } satisfies SourceFilter;
};

const sourceSortsOf = (scope: RecordScope, sorts: readonly SortItem[]) =>
  sorts.map((sort) => {
    const target = requireAttribute(scope, sort.attributeId);
    const column = liveColumnOf(scope, target);

    if (!isSortable(target)) {
      throw badRequest(
        `${target.label} can't be sorted: ${definitionOf(target).label} fields don't sort.`,
      );
    }

    return { column, direction: sort.direction };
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
) => {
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

const groupConditionOf = (scope: RecordScope, group: NonNullable<ListRecordsInput["group"]>) => {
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

  return { conditions: [condition], join: "and" } satisfies FilterGroup;
};

const bothFilters = (first: SourceFilter | null, second: SourceFilter | null) =>
  first && second ? { conditions: [first, second], join: "and" as const } : (first ?? second);

export const listRecords = async (workspace: ActingContext, input: ListRecordsOptions) => {
  const scope = await openScope(workspace, input.object);
  const requested = requestedAttributes(scope, input.attributeIds);
  const targets = openReferenceTargets(scope, requested);

  const view = input.viewId
    ? await viewConfigFor(workspace, input.viewId, scope.object.id, scope.attributes)
    : null;

  const filter = bothFilters(
    await sourceFilterOf(scope, input.filter ?? view?.filter ?? null),
    input.group ? await sourceFilterOf(scope, groupConditionOf(scope, input.group)) : null,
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

  const rows = toRecordRows(scope, page.rows, requested, page.offset);

  return {
    nextCursor: page.nextCursor,
    referenceLabels: await referenceLabelsOf(scope, rows, requested, targets),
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

export const lookUpRows = async (
  scope: RecordScope,
  recordIds: readonly string[],
  select: readonly string[],
) => {
  const unique = [...new Set(recordIds)];
  const found = new Map<string, StoredRow>();

  if (unique.length === 0) {
    return found;
  }

  requireKey(scope.object);

  const rows = await run(scope, () =>
    scope.handle.reader.getMany(scope.binding, unique, [...select]),
  );

  const byCanonical = new Map(rows.flatMap((row) => (row.id ? [[row.id, row]] : [])));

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

const requireRows = async (
  scope: RecordScope,
  recordIds: readonly string[],
  select: readonly string[],
) => {
  const rows = await lookUpRows(scope, recordIds, select);

  return (recordId: string) => {
    const row = rows.get(recordId);

    if (!row) {
      throw missingRecord(scope, recordId);
    }

    return row;
  };
};

export const getRecord = async (
  workspace: WorkspaceContext,
  input: { attributeIds?: readonly string[]; object: string; recordId: string },
) => {
  const scope = await openScope(workspace, input.object);
  const requested = requestedAttributes(scope, input.attributeIds);
  const targets = openReferenceTargets(scope, requested);
  const rows = await lookUpRows(scope, [input.recordId], selectColumns(scope, requested));
  const [record] = toRecordRows(scope, [...rows.values()], requested);

  if (!record) {
    throw missingRecord(scope, input.recordId);
  }

  return { record, referenceLabels: await referenceLabelsOf(scope, [record], requested, targets) };
};

/**
 * What a change to `recordIds` would hit: each record's label (its id when it has none), and the
 * ids no record has.
 */
export const recordsNamed = async (
  workspace: WorkspaceContext,
  input: { object: string; recordIds: readonly string[] },
) => {
  const scope = await openScope(workspace, input.object);

  for (const recordId of input.recordIds) {
    checkRecordId(scope, recordId);
  }

  const { label } = scope;
  const labelColumn = label && hasLiveColumn(label) ? label.columnName : null;
  const rows = await lookUpRows(scope, input.recordIds, labelColumn ? [labelColumn] : []);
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
  target: AttributeRow;
  value: JsonValue;
}

export const columnValues = (writes: readonly ValueWrite[]) =>
  Object.fromEntries(writes.map(({ target, value }) => [target.columnName, value]));

export const parseValues = (
  scope: RecordScope,
  values: Readonly<Record<string, JsonValue>>,
  mode: WriteMode,
) =>
  resolveKeyedAttributes(scope.object.labelPlural, scope.attributes, values).map(
    ({ attribute: target, value: raw }) => {
      liveColumnOf(scope, target);
      const refusal = valueWriteRefusal(target, scope.object, mode);

      if (refusal !== null) {
        throw badValue(target, refusal);
      }

      return { target, value: parseFieldValue(definitionOf(target), target, raw) };
    },
  );

const provenanceOf = (
  scope: RecordScope,
  writes: readonly ValueWrite[],
  provenance: Readonly<Record<string, Provenance>> | undefined,
) => {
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
  work: (scope: RecordScope) => Promise<T>,
) => {
  const write: WriteLogEntry = { id: randomUUID(), kind, object };

  try {
    const scope = await openScope(workspace, object);
    write.object = objectLogName(scope.object);

    return await work(scope);
  } catch (error) {
    const failure = writeFailureOf(write, error);
    logWriteFailure(write, failure);
    throw failure;
  }
};

/** From the COMMIT on the call never fails, since a retry would create the records twice. */
export const createRecords = (
  workspace: WorkspaceContext,
  input: { object: string; records: readonly { values: Readonly<Record<string, JsonValue>> }[] },
) =>
  loggedWrite("create", workspace, input.object, async (scope) => {
    if (input.records.length === 0 || input.records.length > MAX_CREATE_RECORDS) {
      throw badRequest(`Create between 1 and ${MAX_CREATE_RECORDS} records at once.`);
    }

    assertCan(scope.dto, "insert");
    const writes = input.records.map((record) => parseValues(scope, record.values, "create"));

    const inserted = await run(scope, () =>
      scope.handle.writer.insert(scope.binding, writes.map(columnValues)),
    );

    const created = inserted.flatMap((row, index) =>
      row.id === null ? [] : [{ id: row.id, values: row.values, writes: writes[index] ?? [] }],
    );

    const activityIds = await recordActivity(
      scope.workspace,
      scope.object,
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

  const rowOf = await requireRows(scope, recordIds, []);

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
        column: target.columnName,
        provenance: update.provenance.get(target.id),
      });
    }

    byRecord.set(update.recordId, entry);
  }

  return [...byRecord].flatMap(([recordId, { after, fields }]) => {
    const changes = [...fields].flatMap(([attributeId, { column, provenance }]) => {
      const change = {
        after: toStorableJson(after?.values[column] ?? null),
        attributeId,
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

const updateAll = async (scope: RecordScope, updates: readonly RecordUpdate[]) => {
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
    assertCan(scope.dto, "update");
  }

  if (!writing) {
    const rowOf = await requireRows(
      scope,
      planned.map((update) => update.recordId),
      selectColumns(scope, scope.attributes),
    );

    return {
      activityIds: [],
      records: toRecordRows(
        scope,
        planned.map((update) => rowOf(update.recordId)),
        scope.attributes,
      ),
    };
  }

  const written = await run(scope, () =>
    scope.handle.writer.updateMany(
      scope.binding,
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

  const activityIds = await recordActivity(
    scope.workspace,
    scope.object,
    updatedEntries(canonical, written),
  );

  return { activityIds, records: lastRowsOf(scope, canonical, written) };
};

export const updateRecord = (
  workspace: WorkspaceContext,
  input: RecordUpdate & { object: string },
) =>
  loggedWrite("update", workspace, input.object, async (scope) => {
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
) => loggedWrite("update", workspace, input.object, (scope) => updateAll(scope, input.updates));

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

    const refusal = valueWriteRefusal(target, scope.object, "update");

    if (refusal !== null) {
      throw badValue(target, refusal);
    }

    return { change, target };
  });

export const revertRecordUpdates = (
  workspace: WorkspaceContext,
  objectId: string,
  reverts: readonly RecordRevert[],
) =>
  loggedWrite("update", workspace, objectId, async (scope) => {
    assertCan(scope.dto, "update");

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

    const activityIds = await recordActivity(
      scope.workspace,
      scope.object,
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
  loggedWrite("delete", workspace, input.object, async (scope) => {
    assertCan(scope.dto, "delete");
    requireKey(scope.object);

    for (const recordId of input.recordIds) {
      checkRecordId(scope, recordId);
    }

    const removed = await run(scope, () =>
      scope.handle.writer.delete(scope.binding, [...new Set(input.recordIds)]),
    );

    const activityIds = await recordActivity(
      scope.workspace,
      scope.object,
      removed.recordIds.map((recordId) => ({ body: { kind: "record_deleted" }, recordId })),
    );

    return { activityIds, deleted: removed.count };
  });

const searchObject = async (scope: RecordScope, query: string, limit: number) => {
  requireKey(scope.object);
  const { label } = scope;
  const labelColumn = label && hasLiveColumn(label) ? label.columnName : null;

  const search = query
    ? { columns: labelColumn ? [labelColumn] : searchColumnsOf(scope), text: query }
    : null;

  const page = await pageOf(
    scope,
    { ...rowsQueryOf(scope, null, {}), search },
    {
      cursor: null,
      limit,
      select: selectColumns(scope, label ? [label] : []),
      sorts: labelColumn ? [{ column: labelColumn, direction: "asc" }] : [],
    },
  );

  return page.rows.flatMap((row) => {
    if (!row.id) {
      return [];
    }

    const text = labelColumn ? labelText(row.values[labelColumn]) : null;

    return [{ id: row.id, label: text || row.id, object: scope.object.slug }];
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

  if (input.object) {
    const scope = await openScope(workspace, input.object);

    return { results: await searchObject(scope, query, input.limit) };
  }

  const { objects } = await listObjects(workspace);

  const searched = await loadObjectSchemas(
    db,
    workspace.organizationId,
    objects
      .filter((object) => isListed(object) && object.primaryKey !== null)
      .slice(0, SEARCHED_OBJECTS)
      .map((object) => object.id),
  );

  const settled = await Promise.allSettled(
    searched.map(async (rows) =>
      searchObject(await presentScope(workspace, rows), query, input.limit),
    ),
  );

  const results = settled.flatMap((found) => (found.status === "fulfilled" ? found.value : []));

  const skipped = searched
    .filter((_, index) => settled[index]?.status === "rejected")
    .map((rows) => rows.object.slug);

  const failures = settled.flatMap((found) => (found.status === "rejected" ? [found.reason] : []));
  await resyncAfterRefusal(workspace.organizationId, failures);

  return skipped.length > 0 ? { results, skipped } : { results };
};

const inverseReferences = async (organizationId: string, objectId: string) => {
  const rows = await db
    .select({ attribute })
    .from(attribute)
    .innerJoin(
      crmObject,
      and(
        eq(crmObject.organizationId, attribute.organizationId),
        eq(crmObject.id, attribute.objectId),
      ),
    )
    .where(
      and(
        eq(attribute.organizationId, organizationId),
        eq(attribute.type, "record_reference"),
        eq(attribute.drift, "ok"),
        eq(crmObject.drift, "ok"),
        sql`${attribute.config} -> 'reference' ->> 'targetObjectId' = ${objectId}`,
      ),
    )
    .orderBy(
      asc(crmObject.position),
      asc(crmObject.createdAt),
      asc(attribute.position),
      asc(attribute.createdAt),
    )
    .limit(RELATED_REFERENCE_LIMIT);

  return rows.map((row) => row.attribute);
};

export const relatedRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string },
) => {
  const scope = await openScope(workspace, input.object);

  const [rowOf, references] = await Promise.all([
    requireRows(scope, [input.recordId], []),
    inverseReferences(workspace.organizationId, scope.object.id),
  ]);

  const record = rowOf(input.recordId);
  const liveColumns = new Set(scope.binding.columns.map((column) => column.column));
  const openOwner = reachedScopes(scope);

  const related = await Promise.all(
    references.map(async (reference) => {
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

      const filter: SourceFilter = {
        conditions: [{ column: owning.columnName, operator: "eq", value: record.id }],
        join: "and",
      };

      const [page, total] = await pageAndCount(owner, rowsQueryOf(owner, filter, {}), {
        cursor: null,
        limit: RELATED_ROW_LIMIT,
        select: selectColumns(owner, requested),
        sorts: [],
      });

      return {
        attribute: toAttribute(owning, owner.dto),
        attributes: owner.attributes.map((row) => toAttribute(row, owner.dto)),
        object: owner.dto,
        rows: toRecordRows(owner, page.rows, requested),
        total: total ?? {
          count: page.rows.length,
          kind: page.nextCursor === null ? "exact" : "at_least",
        },
      } satisfies RelatedRecords | null;
    }),
  );

  return { related: related.filter((group) => group !== null) };
};

/** Unlike a write's activity, the comment is the write: when it can't be saved, it fails. */
export const commentOnRecord = (
  workspace: WorkspaceContext,
  input: { message: string; object: string; recordId: string },
) =>
  loggedWrite("comment", workspace, input.object, async (scope) => {
    checkRecordId(scope, input.recordId);
    const rowOf = await requireRows(scope, [input.recordId], []);

    return {
      objectLabel: scope.object.labelSingular,
      row: await insertActivityRow(db, workspace, {
        body: { kind: "comment", message: input.message },
        objectId: scope.object.id,
        recordId: rowOf(input.recordId).id,
      }),
    };
  });
