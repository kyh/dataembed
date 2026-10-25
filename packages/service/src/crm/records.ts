/**
 * The record service — the one path to records for the API routers, plugins, the copilot and MCP.
 *
 * It resolves attribute ids to columns (and overlay attributes to `record_value` rows), validates
 * writes through the field-type registry, calls the object's data-source adapter, merges overlay
 * values and cell state into rows, resolves reference labels, and records every change on the
 * record's timeline (`record_event`) with the acting principal. Customer rows are never copied
 * into our database.
 */
import { createHash } from "node:crypto";

import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import { OPERATORS_BY_VARIANT } from "@repo/contract/crm/filter-schema";
import type { JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  ListRecordsInput,
  RecordChange,
  RecordPage,
  RecordSearchResult,
  ReferenceLabels,
  RelatedRecords,
} from "@repo/contract/record/record-schema";
import type { CellWrite } from "@repo/plugin-sdk/server";
import { and, desc, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, recordEvent, recordValue } from "@repo/db/drizzle-schema";

import type {
  AdapterCondition,
  AdapterFilter,
  AdapterRow,
  AdapterSort,
  DataSourceAdapter,
  ObjectBinding,
} from "../datasource/adapter";
import { escapeLike, LIKE_ESCAPE } from "../datasource/postgres/sql";
import { decodeRecordId } from "../datasource/record-id";
import { emitWorkspaceEvent } from "../plugins/events";
import { resolveFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope } from "../workspace/workspace-context";
import { adapterForDataSource } from "./adapters";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject, toRecordEvent } from "./dto";
import type { ColumnLabeler } from "./errors";
import { badRequest, forbidden, notFound, toClientError, withClientErrors } from "./errors";
import type { FieldTypeDefinition } from "./field-types";
import { parseFieldValue } from "./field-types";
import type { ColumnAttributeRow } from "./metadata";
import { bindingOf, isColumnAttribute, loadObjectSchema } from "./metadata";
import type { OverlayWrite, RecordValueRow } from "./overlay";
import {
  deleteOverlayRows,
  loadOverlayRows,
  overlayCondition,
  toCellMeta,
  writeOverlayRows,
} from "./overlay";
import { requireObjectView } from "./views";

/** Total counts stop at this many records (`exact: false` beyond). */
const RECORD_COUNT_CAP = 10_000;
const DEFAULT_LIMIT = 50;
const SEARCH_COLUMN_LIMIT = 20;
const RELATED_REFERENCE_LIMIT = 20;
const RELATED_ROW_LIMIT = 20;
/** Date filters run in UTC: the contract carries no viewer time zone yet. */
const TIME_ZONE = "UTC";
const SEARCHABLE_VARIANTS: ReadonlySet<FilterVariant> = new Set(["select", "text"]);
/** Operators a reference attribute accepts beyond its variant's (value: a target record id). */
const REFERENCE_OPERATORS = new Set(["eq", "ne", "inArray", "notInArray"]);

/** An object opened for record work: metadata, binding and adapter. */
interface RecordScope {
  adapter: DataSourceAdapter;
  attributes: AttributeRow[];
  binding: ObjectBinding;
  byId: ReadonlyMap<string, AttributeRow>;
  dto: CrmObject;
  labelOf: ColumnLabeler;
  object: ObjectRow;
  source: DataSourceRow;
  workspace: WorkspaceContext;
}

const openScope = async (workspace: WorkspaceContext, ref: string): Promise<RecordScope> => {
  const {
    attributes,
    dataSource: source,
    object,
  } = await loadObjectSchema(db, workspace.organizationId, ref);
  const byColumn = new Map(
    attributes.flatMap((row) => (row.columnName ? [[row.columnName, row.label]] : [])),
  );
  return {
    adapter: adapterForDataSource(source),
    attributes,
    binding: bindingOf(object, attributes),
    byId: new Map(attributes.map((row) => [row.id, row])),
    dto: toCrmObject(object, source),
    labelOf: (columnName) => byColumn.get(columnName) ?? null,
    object,
    source,
    workspace,
  };
};

const keyOf = (scope: RecordScope) => {
  const key = scope.binding.primaryKey;
  if (!key || key.length === 0) {
    throw badRequest(
      `${scope.object.labelPlural} has no key, so its records can't be opened or changed. Set a key for it first.`,
    );
  }
  return key;
};

/** Validates a record id against the object's key (arity, JSON shape). */
const checkRecordId = (scope: RecordScope, recordId: string) => {
  try {
    decodeRecordId(recordId, keyOf(scope).length);
  } catch (error) {
    throw toClientError(error);
  }
};

const fieldTypeOf = (row: AttributeRow): FieldTypeDefinition => {
  const definition = resolveFieldType(row.type);
  if (!definition) {
    throw badRequest(`${row.label} has an unknown type "${row.type}".`);
  }
  return definition;
};

const requireAttribute = (scope: RecordScope, attributeId: string) => {
  const row = scope.byId.get(attributeId);
  if (!row) {
    throw badRequest(`${scope.object.labelPlural} has no attribute ${attributeId}.`);
  }
  return row;
};

/** Live attributes: overlay ones, and column ones whose column still exists. */
const isLive = (row: AttributeRow) => row.storage === "overlay" || isColumnAttribute(row);

const requestedAttributes = (scope: RecordScope, attributeIds: readonly string[] | undefined) =>
  attributeIds
    ? attributeIds.map((id) => requireAttribute(scope, id)).filter(isLive)
    : scope.attributes.filter(isLive);

const columnAttributes = (rows: readonly AttributeRow[]) => rows.filter(isColumnAttribute);

const overlayAttributes = (rows: readonly AttributeRow[]) =>
  rows.filter((row) => row.storage === "overlay");

/** Columns to select: the requested column attributes plus the key. */
const selectColumns = (scope: RecordScope, rows: readonly AttributeRow[]) => [
  ...new Set([
    ...(scope.binding.primaryKey ?? []),
    ...columnAttributes(rows).map((row) => row.columnName),
  ]),
];

const run = <T>(scope: RecordScope, work: () => Promise<T>) =>
  withClientErrors(work, scope.labelOf);

// ─── reading ────────────────────────────────────────────────────────────────

/** Stable ids for rows of a keyless object (display only; they can't be opened). */
const keylessIds = (rows: readonly AdapterRow[]) => {
  const seen = new Map<string, number>();
  return rows.map((row) => {
    const hash = createHash("sha256").update(JSON.stringify(row.values)).digest("base64url");
    const base = `~${hash.slice(0, 16)}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}.${count}`;
  });
};

/** Adapter rows → record rows: values keyed by attribute id, overlay values and cell state merged. */
const toRecordRows = async (
  scope: RecordScope,
  rows: readonly AdapterRow[],
  requested: readonly AttributeRow[],
): Promise<RecordRow[]> => {
  const hasKey = scope.binding.primaryKey !== null;
  const ids = hasKey ? rows.map((row) => row.id ?? "") : keylessIds(rows);
  const overlay = hasKey ? overlayAttributes(requested) : [];
  const cells = await loadOverlayRows(
    scope.workspace.organizationId,
    scope.object.id,
    overlay.map((row) => row.id),
    ids,
  );
  return rows.map((row, index) => {
    const id = ids[index] ?? "";
    const record: RecordRow = { cells: {}, id, values: {} };
    for (const target of requested) {
      if (isColumnAttribute(target)) {
        record.values[target.id] = row.values[target.columnName] ?? null;
      }
    }
    for (const target of overlay) {
      const cell = cells.get(id)?.get(target.id);
      record.values[target.id] = cell?.value ?? null;
      if (cell) {
        record.cells[target.id] = toCellMeta(cell);
      }
    }
    return record;
  });
};

/** The value a reference attribute holds, as the target's record id. */
const referenceId = (value: JsonValue | undefined) => {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  return Array.isArray(value) ? JSON.stringify(value) : String(value);
};

const labelText = (value: JsonValue | undefined) =>
  value === undefined || value === null ? null : String(value);

/** Labels of the given records of one object (`recordId → label`). */
const labelsOf = async (
  workspace: WorkspaceContext,
  objectId: string,
  recordIds: readonly string[],
) => {
  const labels: Record<string, string> = {};
  const target = await openScope(workspace, objectId);
  const label = target.object.labelAttributeId
    ? target.byId.get(target.object.labelAttributeId)
    : undefined;
  if (!label || target.binding.primaryKey === null) {
    return labels;
  }
  if (isColumnAttribute(label)) {
    const rows = await run(target, () =>
      target.adapter.getMany(target.binding, [...recordIds], [label.columnName]),
    );
    for (const row of rows) {
      const text = labelText(row.values[label.columnName]);
      if (row.id && text) {
        labels[row.id] = text;
      }
    }
    return labels;
  }
  const cells = await loadOverlayRows(workspace.organizationId, objectId, [label.id], recordIds);
  for (const [recordId, byAttribute] of cells) {
    const text = labelText(byAttribute.get(label.id)?.value);
    if (text) {
      labels[recordId] = text;
    }
  }
  return labels;
};

/**
 * Labels for the records that reference attributes in `rows` point at: one batched lookup per
 * target object. References whose target columns aren't the target's key are skipped.
 */
const referenceLabelsOf = async (
  scope: RecordScope,
  rows: readonly RecordRow[],
  requested: readonly AttributeRow[],
): Promise<ReferenceLabels> => {
  const idsByTarget = new Map<string, Set<string>>();
  for (const target of requested) {
    const reference = target.type === "record_reference" ? target.config.reference : undefined;
    if (!reference) {
      continue;
    }
    const ids = idsByTarget.get(reference.targetObjectId) ?? new Set<string>();
    for (const row of rows) {
      const id = referenceId(row.values[target.id]);
      if (id) {
        ids.add(id);
      }
    }
    idsByTarget.set(reference.targetObjectId, ids);
  }
  const labels: ReferenceLabels = {};
  for (const [targetObjectId, ids] of idsByTarget) {
    if (ids.size > 0) {
      labels[targetObjectId] = await labelsOf(scope.workspace, targetObjectId, [...ids]);
    }
  }
  return labels;
};

const operatorAllowed = (row: AttributeRow, variant: FilterVariant, operator: string) =>
  OPERATORS_BY_VARIANT[variant].some((allowed) => allowed === operator) ||
  (row.type === "record_reference" && REFERENCE_OPERATORS.has(operator));

/**
 * The adapter filter for a filter group: column conditions map to their column, overlay
 * conditions are evaluated in our database and pushed down as record-id sets.
 */
const adapterFilterOf = async (
  scope: RecordScope,
  filter: FilterGroup | null,
): Promise<AdapterFilter | null> => {
  if (!filter || filter.conditions.length === 0) {
    return null;
  }
  const conditions: AdapterCondition[] = [];
  for (const condition of filter.conditions) {
    const target = requireAttribute(scope, condition.attributeId);
    const { filterVariant } = fieldTypeOf(target);
    if (!operatorAllowed(target, filterVariant, condition.operator)) {
      throw badRequest(`${target.label} can't be filtered with "${condition.operator}".`);
    }
    if (isColumnAttribute(target)) {
      conditions.push({
        column: target.columnName,
        kind: "column",
        operator: condition.operator,
        value: condition.value,
      });
      continue;
    }
    if (target.storage !== "overlay") {
      throw badRequest(`${target.label} no longer exists in the source table.`);
    }
    keyOf(scope);
    const pushed = await overlayCondition(
      {
        attributeId: target.id,
        filterVariant,
        label: target.label,
        organizationId: scope.workspace.organizationId,
        type: target.type,
      },
      condition,
      TIME_ZONE,
    );
    if (pushed) {
      conditions.push(pushed);
    }
  }
  return { conditions, join: filter.join };
};

const adapterSortsOf = (scope: RecordScope, sorts: readonly SortItem[]): AdapterSort[] => {
  if (sorts.length === 0) {
    const created = scope.attributes.find(
      (row) => row.isSystem && row.columnName === "created_at" && isColumnAttribute(row),
    );
    return created?.columnName ? [{ column: created.columnName, direction: "asc" }] : [];
  }
  return sorts.map((sort) => {
    const target = requireAttribute(scope, sort.attributeId);
    if (!isColumnAttribute(target)) {
      throw badRequest(`${target.label} can't be sorted: only values stored in the table can.`);
    }
    return { column: target.columnName, direction: sort.direction };
  });
};

/** Text-ish column attributes free-text search runs across. */
const searchColumnsOf = (scope: RecordScope) =>
  columnAttributes(scope.attributes)
    .filter((row) => !row.isArray && SEARCHABLE_VARIANTS.has(fieldTypeOf(row).filterVariant))
    .slice(0, SEARCH_COLUMN_LIMIT)
    .map((row) => row.columnName);

export type ListRecordsOptions = Omit<ListRecordsInput, "limit"> & { limit?: number };

/**
 * A page of records: a saved view's filter, sorts and search unless the input overrides them,
 * keyset-paged, with a capped total and the labels of referenced records.
 */
export const listRecords = async (
  workspace: WorkspaceContext,
  input: ListRecordsOptions,
): Promise<RecordPage> => {
  assertScope(workspace, "records:read");
  const scope = await openScope(workspace, input.object);
  const view = input.viewId
    ? await requireObjectView(
        workspace.organizationId,
        scope.object.id,
        input.viewId,
        scope.attributes,
      )
    : null;
  const requested = requestedAttributes(scope, input.attributeIds);
  const filter = await adapterFilterOf(scope, input.filter ?? view?.filter ?? null);
  const searchText = (input.search ?? view?.search ?? "").trim();
  const search = searchText ? { columns: searchColumnsOf(scope), text: searchText } : null;
  const query = { filter, object: scope.binding, search, timeZone: TIME_ZONE };
  const [page, total] = await run(scope, () =>
    Promise.all([
      scope.adapter.list({
        ...query,
        cursor: input.cursor ?? null,
        limit: input.limit ?? DEFAULT_LIMIT,
        select: selectColumns(scope, requested),
        sorts: adapterSortsOf(scope, input.sorts ?? view?.sorts ?? []),
      }),
      scope.adapter.count(query, RECORD_COUNT_CAP),
    ]),
  );
  const rows = await toRecordRows(scope, page.rows, requested);
  return {
    nextCursor: page.nextCursor,
    referenceLabels: await referenceLabelsOf(scope, rows, requested),
    rows,
    total,
  };
};

/** Records by id, in the order asked (missing ones are left out). */
const fetchRecords = async (scope: RecordScope, recordIds: readonly string[]) => {
  keyOf(scope);
  const requested = scope.attributes.filter(isLive);
  const rows = await run(scope, () =>
    scope.adapter.getMany(scope.binding, [...recordIds], selectColumns(scope, requested)),
  );
  const records = await toRecordRows(scope, rows, requested);
  const byId = new Map(records.map((record) => [record.id, record]));
  return {
    records: recordIds.flatMap((id) => {
      const record = byId.get(id);
      return record ? [record] : [];
    }),
    requested,
  };
};

const fetchRecord = async (scope: RecordScope, recordId: string) => {
  const { records, requested } = await fetchRecords(scope, [recordId]);
  const [record] = records;
  if (!record) {
    throw notFound(`No ${scope.object.labelSingular.toLowerCase()} with id ${recordId}.`);
  }
  return { record, requested };
};

export const getRecord = async (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string },
) => {
  assertScope(workspace, "records:read");
  const scope = await openScope(workspace, input.object);
  const { record, requested } = await fetchRecord(scope, input.recordId);
  return { record, referenceLabels: await referenceLabelsOf(scope, [record], requested) };
};

export const getRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordIds: readonly string[] },
) => {
  assertScope(workspace, "records:read");
  const scope = await openScope(workspace, input.object);
  const { records } = await fetchRecords(scope, input.recordIds);
  return records;
};

// ─── writing ────────────────────────────────────────────────────────────────

interface ValueWrites {
  columns: Record<string, JsonValue>;
  /** Column attribute by column name (for diffs). */
  columnTargets: ColumnAttributeRow[];
  overlay: { target: AttributeRow; value: JsonValue }[];
}

/** Splits and validates written values into column and overlay writes. */
const splitValues = (
  scope: RecordScope,
  values: Readonly<Record<string, JsonValue>>,
  mode: "create" | "update",
): ValueWrites => {
  const writes: ValueWrites = { columnTargets: [], columns: {}, overlay: [] };
  for (const [attributeId, raw] of Object.entries(values)) {
    const target = requireAttribute(scope, attributeId);
    if (target.isSystem || target.isReadOnly) {
      throw badRequest(`${target.label} is read-only.`);
    }
    if (mode === "update" && target.isPrimaryKey) {
      throw badRequest(`${target.label} is part of the record's key and can't be changed.`);
    }
    const value = parseFieldValue(
      fieldTypeOf(target),
      { config: target.config, isNullable: target.isNullable, label: target.label },
      raw,
    );
    if (isColumnAttribute(target)) {
      writes.columns[target.columnName] = value;
      writes.columnTargets.push(target);
    } else if (target.storage === "overlay") {
      writes.overlay.push({ target, value });
    } else {
      throw badRequest(`${target.label} no longer exists in the source table.`);
    }
  }
  return writes;
};

const hasColumnWrites = (writes: ValueWrites) => writes.columnTargets.length > 0;

const assertCan = (scope: RecordScope, allowed: boolean, action: string) => {
  if (!allowed) {
    const reason =
      scope.source.accessMode === "read_only"
        ? "its data source is connected read-only"
        : "the database doesn't allow it";
    throw forbidden(`Records of ${scope.object.labelPlural} can't be ${action}: ${reason}.`);
  }
};

const overlayWritesOf = (
  scope: RecordScope,
  recordId: string,
  writes: ValueWrites,
): OverlayWrite[] =>
  writes.overlay.map(({ target, value }) => ({
    attributeId: target.id,
    error: null,
    provenance: { actor: scope.workspace.actor },
    recordId,
    status: "done",
    value,
  }));

const sameValue = (a: JsonValue, b: JsonValue) => JSON.stringify(a) === JSON.stringify(b);

const insertEvent = async (
  scope: RecordScope,
  recordId: string,
  kind: "created" | "updated" | "deleted" | "enriched",
  changes: RecordChange[],
) => {
  await db.insert(recordEvent).values({
    actor: scope.workspace.actor,
    changes,
    kind,
    objectId: scope.object.id,
    organizationId: scope.workspace.organizationId,
    recordId,
  });
};

export const createRecord = async (
  workspace: WorkspaceContext,
  input: { object: string; values: Readonly<Record<string, JsonValue>> },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  keyOf(scope);
  assertCan(scope, scope.dto.canInsert, "created");
  const writes = splitValues(scope, input.values, "create");
  const inserted = await run(scope, () => scope.adapter.insert(scope.binding, writes.columns));
  const recordId = inserted.id;
  if (!recordId) {
    throw new Error("The inserted record has no id.");
  }
  await writeOverlayRows(
    db,
    workspace.organizationId,
    scope.object.id,
    overlayWritesOf(scope, recordId, writes),
  );
  const changes = [
    ...writes.columnTargets.map((target) => ({
      after: inserted.values[target.columnName] ?? null,
      attributeId: target.id,
      before: null,
    })),
    ...writes.overlay.map(({ target, value }) => ({
      after: value,
      attributeId: target.id,
      before: null,
    })),
  ];
  await insertEvent(scope, recordId, "created", changes);
  void emitWorkspaceEvent({
    name: "record.created",
    payload: { object: scope.dto, recordId },
    workspace,
  });
  const { record } = await fetchRecord(scope, recordId);
  return { record };
};

/** Validated writes for one record → applied, diffed, logged and announced. */
const applyUpdate = async (scope: RecordScope, recordId: string, writes: ValueWrites) => {
  const before = await run(scope, () =>
    scope.adapter.getMany(scope.binding, [recordId], selectColumns(scope, writes.columnTargets)),
  );
  const [beforeRow] = before;
  if (!beforeRow) {
    throw notFound(`No ${scope.object.labelSingular.toLowerCase()} with id ${recordId}.`);
  }
  const overlayIds = writes.overlay.map(({ target }) => target.id);
  const overlayBefore = await loadOverlayRows(
    scope.workspace.organizationId,
    scope.object.id,
    overlayIds,
    [recordId],
  );
  const beforeCells = overlayBefore.get(recordId);
  const after = hasColumnWrites(writes)
    ? await run(scope, () => scope.adapter.update(scope.binding, recordId, writes.columns))
    : beforeRow;
  await writeOverlayRows(
    db,
    scope.workspace.organizationId,
    scope.object.id,
    overlayWritesOf(scope, recordId, writes),
  );
  const changes: RecordChange[] = [
    ...writes.columnTargets.map((target) => ({
      after: after.values[target.columnName] ?? null,
      attributeId: target.id,
      before: beforeRow.values[target.columnName] ?? null,
    })),
    ...writes.overlay.map(({ target, value }) => ({
      after: value,
      attributeId: target.id,
      before: beforeCells?.get(target.id)?.value ?? null,
    })),
  ].filter((change) => !sameValue(change.before, change.after));
  if (changes.length > 0) {
    await insertEvent(scope, recordId, "updated", changes);
    void emitWorkspaceEvent({
      name: "record.updated",
      payload: {
        attributeIds: changes.map((change) => change.attributeId),
        object: scope.dto,
        recordId,
      },
      workspace: scope.workspace,
    });
  }
};

export const updateRecord = async (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string; values: Readonly<Record<string, JsonValue>> },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  checkRecordId(scope, input.recordId);
  const writes = splitValues(scope, input.values, "update");
  if (hasColumnWrites(writes)) {
    assertCan(scope, scope.dto.canUpdate, "edited");
  }
  await applyUpdate(scope, input.recordId, writes);
  const { record } = await fetchRecord(scope, input.recordId);
  return { record };
};

/** Several updates of one object (grid paste, bulk edit). All are validated before any applies. */
export const updateRecords = async (
  workspace: WorkspaceContext,
  input: {
    object: string;
    updates: readonly { recordId: string; values: Readonly<Record<string, JsonValue>> }[];
  },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  const planned = input.updates.map((update) => {
    checkRecordId(scope, update.recordId);
    return { recordId: update.recordId, writes: splitValues(scope, update.values, "update") };
  });
  if (planned.some((update) => hasColumnWrites(update.writes))) {
    assertCan(scope, scope.dto.canUpdate, "edited");
  }
  for (const update of planned) {
    await applyUpdate(scope, update.recordId, update.writes);
  }
  const { records } = await fetchRecords(
    scope,
    planned.map((update) => update.recordId),
  );
  return { records };
};

export const deleteRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordIds: readonly string[] },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  const key = keyOf(scope);
  assertCan(scope, scope.dto.canDelete, "deleted");
  const existing = await run(scope, () =>
    scope.adapter.getMany(scope.binding, [...new Set(input.recordIds)], key),
  );
  const recordIds = existing.flatMap((row) => (row.id ? [row.id] : []));
  if (recordIds.length === 0) {
    return { deleted: 0 };
  }
  const deleted = await run(scope, () => scope.adapter.delete(scope.binding, recordIds));
  await db.transaction(async (tx) => {
    await deleteOverlayRows(tx, workspace.organizationId, scope.object.id, recordIds);
    await tx.insert(recordEvent).values(
      recordIds.map((recordId) => ({
        actor: workspace.actor,
        changes: [],
        kind: "deleted" as const,
        objectId: scope.object.id,
        organizationId: workspace.organizationId,
        recordId,
      })),
    );
  });
  void emitWorkspaceEvent({
    name: "record.deleted",
    payload: { object: scope.dto, recordIds },
    workspace,
  });
  return { deleted };
};

/**
 * Writes overlay cells (status, value, provenance) — how AI and plugin attributes report work.
 * Provenance always names an actor (the caller's, unless given). A cell reaching `done` with a
 * new value adds an `enriched` event to its record's timeline. Record ids are checked for shape,
 * not existence (writers got them from the source a moment ago); no `record.updated` is announced,
 * so enrichment can't trigger itself.
 */
/**
 * The provenance a cell write stores: as given (attributed to the writer when it names no actor),
 * cleared by `null`, and — when omitted — kept for status-only writes but reset to the writer for
 * a new value, since the old evidence described the old value.
 */
const cellProvenance = (cell: CellWrite, workspace: WorkspaceContext) => {
  if (cell.provenance === null) {
    return null;
  }
  if (cell.provenance === undefined) {
    return cell.value === undefined ? undefined : { actor: workspace.actor };
  }
  return { ...cell.provenance, actor: cell.provenance.actor ?? workspace.actor };
};

export const setRecordCells = async (
  workspace: WorkspaceContext,
  input: { cells: readonly CellWrite[]; object: string },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  const writes = input.cells.map((cell): OverlayWrite => {
    const target = requireAttribute(scope, cell.attributeId);
    if (target.storage !== "overlay") {
      throw badRequest(`${target.label} is stored in the table: update the record instead.`);
    }
    checkRecordId(scope, cell.recordId);
    const value =
      cell.value === undefined
        ? undefined
        : parseFieldValue(
            fieldTypeOf(target),
            { config: target.config, isNullable: true, label: target.label },
            cell.value,
          );
    return {
      attributeId: target.id,
      error: cell.error ?? null,
      provenance: cellProvenance(cell, workspace),
      recordId: cell.recordId,
      status: cell.status,
      value,
    };
  });
  const before = await loadOverlayRows(
    workspace.organizationId,
    scope.object.id,
    [...new Set(writes.map((write) => write.attributeId))],
    [...new Set(writes.map((write) => write.recordId))],
  );
  await writeOverlayRows(db, workspace.organizationId, scope.object.id, writes);

  const enriched = new Map<string, RecordChange[]>();
  for (const write of writes) {
    const previous: RecordValueRow | undefined = before.get(write.recordId)?.get(write.attributeId);
    const beforeValue = previous?.value ?? null;
    const afterValue = write.value === undefined ? beforeValue : write.value;
    const finished =
      write.status === "done" &&
      (previous?.status !== "done" || !sameValue(beforeValue, afterValue));
    if (finished) {
      const changes = enriched.get(write.recordId) ?? [];
      changes.push({ after: afterValue, attributeId: write.attributeId, before: beforeValue });
      enriched.set(write.recordId, changes);
    }
  }
  for (const [recordId, changes] of enriched) {
    await insertEvent(scope, recordId, "enriched", changes);
  }
};

// ─── search, related, timeline ──────────────────────────────────────────────

/** Label search on an overlay label attribute: straight from `record_value`. */
const searchOverlayLabels = async (
  scope: RecordScope,
  label: AttributeRow,
  query: string,
  limit: number,
): Promise<RecordSearchResult[]> => {
  const pattern = `%${escapeLike(query)}%`;
  const rows = await db
    .select({ recordId: recordValue.recordId, value: recordValue.value })
    .from(recordValue)
    .where(
      and(
        eq(recordValue.organizationId, scope.workspace.organizationId),
        eq(recordValue.attributeId, label.id),
        query
          ? sql`(${recordValue.value} #>> '{}') ILIKE ${pattern} ESCAPE '${sql.raw(LIKE_ESCAPE)}'`
          : undefined,
      ),
    )
    .limit(limit);
  return rows.map((row) => ({ id: row.recordId, label: labelText(row.value) ?? row.recordId }));
};

/**
 * Label search through the adapter: `iLike` on the label column, or free-text search across
 * text columns when the object has no column label (results are then labelled by id).
 */
const searchColumnLabels = async (
  scope: RecordScope,
  labelColumn: string | null,
  query: string,
  limit: number,
): Promise<RecordSearchResult[]> => {
  let filter: AdapterFilter | null = null;
  let search: { columns: string[]; text: string } | null = null;
  if (query && labelColumn) {
    filter = {
      conditions: [{ column: labelColumn, kind: "column", operator: "iLike", value: query }],
      join: "and",
    };
  } else if (query) {
    search = { columns: searchColumnsOf(scope), text: query };
  }
  const page = await run(scope, () =>
    scope.adapter.list({
      cursor: null,
      filter,
      limit,
      object: scope.binding,
      search,
      select: [...(scope.binding.primaryKey ?? []), ...(labelColumn ? [labelColumn] : [])],
      sorts: labelColumn ? [{ column: labelColumn, direction: "asc" }] : [],
      timeZone: TIME_ZONE,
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

/** Records whose label matches `query` (case-insensitive), for pickers and mentions. */
export const searchRecords = async (
  workspace: WorkspaceContext,
  input: { limit: number; object: string; query: string },
): Promise<{ results: RecordSearchResult[] }> => {
  assertScope(workspace, "records:read");
  const scope = await openScope(workspace, input.object);
  keyOf(scope);
  const label = scope.object.labelAttributeId
    ? scope.byId.get(scope.object.labelAttributeId)
    : undefined;
  const query = input.query.trim();
  if (label?.storage === "overlay") {
    return { results: await searchOverlayLabels(scope, label, query, input.limit) };
  }
  const labelColumn = label && isColumnAttribute(label) ? label.columnName : null;
  return { results: await searchColumnLabels(scope, labelColumn, query, input.limit) };
};

/** Reference attributes (on any object) whose target is `objectId`. */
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

/** The value referencing records hold for this record: its id, or its referenced column. */
const referencedValue = async (scope: RecordScope, recordId: string, targetColumn: string) => {
  const key = keyOf(scope);
  if (key.length === 1 && key[0] === targetColumn) {
    return recordId;
  }
  const [row] = await run(scope, () =>
    scope.adapter.getMany(scope.binding, [recordId], [targetColumn]),
  );
  return referenceId(row?.values[targetColumn]);
};

/** Records on other objects that reference this one, grouped by referencing attribute. */
export const relatedRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string },
): Promise<{ related: RelatedRecords[] }> => {
  assertScope(workspace, "records:read");
  const scope = await openScope(workspace, input.object);
  await fetchRecord(scope, input.recordId);
  const related: RelatedRecords[] = [];
  for (const reference of await inverseReferences(workspace.organizationId, scope.object.id)) {
    const mapping = reference.config.reference;
    const [targetColumn] = mapping?.targetColumns ?? [];
    if (!reference.columnName || !targetColumn || mapping?.columns.length !== 1) {
      continue;
    }
    const value = await referencedValue(scope, input.recordId, targetColumn);
    if (!value) {
      continue;
    }
    const owner = await openScope(workspace, reference.objectId);
    const owning = owner.byId.get(reference.id);
    if (!owning || !isColumnAttribute(owning)) {
      continue;
    }
    const requested = owner.attributes.filter(isLive);
    const query = {
      filter: {
        conditions: [
          { column: owning.columnName, kind: "column" as const, operator: "eq" as const, value },
        ],
        join: "and" as const,
      },
      object: owner.binding,
      search: null,
      timeZone: TIME_ZONE,
    };
    const [page, total] = await run(owner, () =>
      Promise.all([
        owner.adapter.list({
          ...query,
          cursor: null,
          limit: RELATED_ROW_LIMIT,
          select: selectColumns(owner, requested),
          sorts: adapterSortsOf(owner, []),
        }),
        owner.adapter.count(query, RECORD_COUNT_CAP),
      ]),
    );
    related.push({
      attribute: toAttribute(owning),
      object: owner.dto,
      rows: await toRecordRows(owner, page.rows, requested),
      total: total.count,
    });
  }
  return { related };
};

export const listRecordEvents = async (
  workspace: WorkspaceContext,
  input: { limit: number; object: string; recordId: string },
) => {
  assertScope(workspace, "records:read");
  const scope = await openScope(workspace, input.object);
  const rows = await db
    .select()
    .from(recordEvent)
    .where(
      and(
        eq(recordEvent.organizationId, workspace.organizationId),
        eq(recordEvent.objectId, scope.object.id),
        eq(recordEvent.recordId, input.recordId),
      ),
    )
    .orderBy(desc(recordEvent.createdAt))
    .limit(input.limit);
  return { events: rows.map(toRecordEvent) };
};

export const commentOnRecord = async (
  workspace: WorkspaceContext,
  input: { message: string; object: string; recordId: string },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  await fetchRecord(scope, input.recordId);
  const [row] = await db
    .insert(recordEvent)
    .values({
      actor: workspace.actor,
      changes: [],
      kind: "comment",
      message: input.message,
      objectId: scope.object.id,
      organizationId: workspace.organizationId,
      recordId: input.recordId,
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the comment returned no row.");
  }
  return { event: toRecordEvent(row) };
};
