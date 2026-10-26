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
import type { CellStatus, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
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
import { assertScope, hasScope } from "../workspace/workspace-context";
import { adapterForDataSource } from "./adapters";
import { loadWorkspaceObject } from "./bootstrap";
import type { DbExecutor, DbTransaction } from "./db-executor";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject, toRecordEvent } from "./dto";
import type { ColumnLabeler } from "./errors";
import {
  badRequest,
  forbidden,
  isSourceUnavailable,
  notFound,
  toClientError,
  withClientErrors,
} from "./errors";
import type { FieldTypeDefinition } from "./field-types";
import { parseFieldValue } from "./field-types";
import { isOperatorAllowed } from "./filter-operators";
import type { ColumnAttributeRow } from "./metadata";
import { bindingOf, isColumnAttribute } from "./metadata";
import type { OverlayWrite, RecordValueRow } from "./overlay";
import {
  cellsChangedSince,
  deleteOverlayRows,
  loadOverlayRows,
  overlayCondition,
  toCellMeta,
  updateOverlayStatusIf,
  writeOverlayRows,
} from "./overlay";
import { deletedSinceFirstAttempt, lockRecordBookkeeping } from "./replay-guard";
import { toStorableProvenance, toStorableText } from "./storable-text";
import { requireObjectView } from "./views";
import type { BookkeepingAttempt } from "./write-bookkeeping";
import { bookkeepingTransaction, writeWithBookkeeping } from "./write-bookkeeping";

/** Total counts stop at this many records (`exact: false` beyond). */
const RECORD_COUNT_CAP = 10_000;
const DEFAULT_LIMIT = 50;
const SEARCH_COLUMN_LIMIT = 20;
const RELATED_REFERENCE_LIMIT = 20;
const RELATED_ROW_LIMIT = 20;
/** Date filters run in UTC unless the caller names the viewer's zone (`records.list`). */
const DEFAULT_TIME_ZONE = "UTC";
const SEARCHABLE_VARIANTS: ReadonlySet<FilterVariant> = new Set(["select", "text"]);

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

/** Every record read and write starts here; a workspace's first one bootstraps it. */
const openScope = async (workspace: WorkspaceContext, ref: string): Promise<RecordScope> => {
  const {
    attributes,
    dataSource: source,
    object,
  } = await loadWorkspaceObject(workspace.organizationId, ref);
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
    db,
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

/** Whether `columns` are exactly the object's key, in order: what a reference must target. */
const isKeyOf = (scope: RecordScope, columns: readonly string[] | undefined) => {
  const key = scope.binding.primaryKey;
  return (
    key !== null &&
    columns !== undefined &&
    key.length === columns.length &&
    key.every((column, index) => column === columns[index])
  );
};

/** Labels of the given records of one object (`recordId → label`). */
const labelsOf = async (target: RecordScope, recordIds: readonly string[]) => {
  const labels: Record<string, string> = {};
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
  const cells = await loadOverlayRows(
    db,
    target.workspace.organizationId,
    target.object.id,
    [label.id],
    recordIds,
  );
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
  const labels: ReferenceLabels = {};
  for (const [targetObjectId, references] of byTarget) {
    if (valuesOf(references).size === 0) {
      continue;
    }
    const target = await openScope(scope.workspace, targetObjectId);
    // A value that isn't the target's key (a foreign key to another unique column) is no record id.
    const ids = valuesOf(
      references.filter((reference) => isKeyOf(target, reference.config.reference?.targetColumns)),
    );
    if (ids.size > 0) {
      labels[targetObjectId] = await labelsOf(target, [...ids]);
    }
  }
  return labels;
};

/**
 * The adapter filter for a filter group: column conditions map to their column, overlay
 * conditions are evaluated in our database and pushed down as record-id sets.
 */
const adapterFilterOf = async (
  scope: RecordScope,
  filter: FilterGroup | null,
  timeZone: string,
): Promise<AdapterFilter | null> => {
  if (!filter || filter.conditions.length === 0) {
    return null;
  }
  const conditions: AdapterCondition[] = [];
  for (const condition of filter.conditions) {
    const target = requireAttribute(scope, condition.attributeId);
    const { filterVariant } = fieldTypeOf(target);
    if (!isOperatorAllowed(target.type, filterVariant, condition.operator)) {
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
      timeZone,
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
 * keyset-paged, with a capped total and the labels of referenced records. Date filters (column
 * and overlay alike, and the count) mean calendar days in `input.timeZone` (default UTC).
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
  const timeZone = input.timeZone ?? DEFAULT_TIME_ZONE;
  const filter = await adapterFilterOf(scope, input.filter ?? view?.filter ?? null, timeZone);
  const searchText = (input.search ?? view?.search ?? "").trim();
  const search = searchText ? { columns: searchColumnsOf(scope), text: searchText } : null;
  const query = { filter, object: scope.binding, search, timeZone };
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

/** A row as stored, with its canonical record id. */
type StoredRow = AdapterRow & { id: string };

/**
 * Stored rows for record ids, keyed by the id as given. Ids match the way the database compares
 * them, so "01" finds the row whose canonical id is "1" and an upper-case UUID its lower-case
 * form: writes then go under `row.id`, never the id as typed. Ids with no row are left out.
 *
 * At most two source queries: one batch settles every id given in canonical form, and one
 * `matchIds` call settles the rest, each id next to the row it names (a non-canonical id may name
 * the same row as a canonical one, "1" and "01", or no row at all).
 */
const lookUpRows = async (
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
  const rows = await run(scope, () => scope.adapter.getMany(scope.binding, unique, [...select]));
  const byCanonical = new Map(
    rows.flatMap((row): [string, AdapterRow][] => (row.id ? [[row.id, row]] : [])),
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
    scope.adapter.matchIds(scope.binding, unmatched, [...select]),
  );
  for (const { requested, row } of matches) {
    if (row.id && !found.has(requested)) {
      found.set(requested, { ...row, id: row.id });
    }
  }
  return found;
};

const missingRecord = (scope: RecordScope, recordId: string) =>
  notFound(`No ${scope.object.labelSingular.toLowerCase()} with id ${recordId}.`);

/**
 * Records by id, in the order asked (missing ones are left out). Any id the database matches
 * finds its record, which comes back under its canonical id ("01" → "1").
 */
const fetchRecords = async (scope: RecordScope, recordIds: readonly string[]) => {
  const requested = scope.attributes.filter(isLive);
  const rows = await lookUpRows(scope, recordIds, selectColumns(scope, requested));
  const unique = new Map([...rows.values()].map((row) => [row.id, row]));
  const records = await toRecordRows(scope, [...unique.values()], requested);
  const byId = new Map(records.map((record) => [record.id, record]));
  return {
    records: recordIds.flatMap((id) => {
      const record = byId.get(rows.get(id)?.id ?? "");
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

/** A record reduced to its id: what a write returns to a caller that can't read records. */
const idOnly = (recordId: string): RecordRow => ({ cells: {}, id: recordId, values: {} });

/**
 * The records a write returns, in order: as stored, or — for a caller without `records:read` —
 * only their canonical ids (nothing is read), so a write-only key can't read records through
 * writes. Whether a record exists still shows: a write to a missing one is NOT_FOUND.
 */
const writtenRecords = async (scope: RecordScope, recordIds: readonly string[]) => {
  if (!hasScope(scope.workspace, "records:read")) {
    return recordIds.map(idOnly);
  }
  const { records } = await fetchRecords(scope, recordIds);
  return records;
};

const writtenRecord = async (scope: RecordScope, recordId: string) => {
  const [record] = await writtenRecords(scope, [recordId]);
  if (!record) {
    throw missingRecord(scope, recordId);
  }
  return record;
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

/**
 * When a write's events are dated: now, or (a bookkeeping replay) when its first attempt started,
 * so the timeline keeps the order the source committed the writes in (see `write-bookkeeping.ts`).
 */
const eventDate = ({ replayOf }: BookkeepingAttempt) =>
  replayOf === null ? {} : { createdAt: sql`${replayOf}::timestamptz` };

const insertEvent = async (
  scope: RecordScope,
  recordId: string,
  kind: "created" | "updated" | "deleted" | "enriched",
  changes: RecordChange[],
  executor: DbExecutor = db,
  replayOf: string | null = null,
) => {
  await executor.insert(recordEvent).values({
    actor: scope.workspace.actor,
    changes,
    kind,
    objectId: scope.object.id,
    organizationId: scope.workspace.organizationId,
    recordId,
    ...eventDate({ replayOf }),
  });
};

/**
 * Runs a source write with our bookkeeping (overlay values, timeline events) under the two-phase
 * protocol of `writeWithBookkeeping`: the bookkeeping is written in a transaction of ours inside
 * the source's open transaction, the source commits, then ours does. A bookkeeping failure rolls
 * the source back; a source failure (including at COMMIT) rolls ours back. When ours didn't commit
 * after the source did (a slow source COMMIT, a lost connection), the bookkeeping is replayed; only
 * if every replay fails is the split logged with the record ids, and the write still succeeds.
 * `bookkeeping` runs in our transaction (`tx`) and returns the ids it saved activity for. It may
 * run again in a new transaction after an attempt that rolled back, so it derives everything from
 * its arguments and what it reads in `tx` (each callback below does: upserts, a fresh diff, and
 * events that only exist once their transaction commits). On such a replay (`attempt.replayOf`)
 * it leaves overlay values a later write changed meanwhile as they are, and dates its events and
 * overlay values when the first attempt started. Its bookkeeping slots are the workspace's, in the
 * fast lane for the managed source and the external lane for a connected database; `bookkeeping`
 * itself only ever uses our database.
 */
const writeRecords = <Result, Args extends unknown[]>(
  scope: RecordScope,
  sourceWrite: (beforeCommit: (...args: Args) => Promise<void>) => Promise<Result>,
  bookkeeping: (
    tx: DbTransaction,
    attempt: BookkeepingAttempt,
    ...args: Args
  ) => Promise<readonly string[]>,
): Promise<Result> =>
  writeWithBookkeeping<Result, Args>({
    bookkeeping,
    label: `${scope.object.labelPlural} (${scope.object.id})`,
    // The managed source's COMMIT is ours (milliseconds); a connected database's isn't.
    lane: scope.source.kind === "managed" ? "fast" : "external",
    sourceWrite: (beforeCommit) => run(scope, () => sourceWrite(beforeCommit)),
    workspaceId: scope.workspace.organizationId,
  });

/**
 * Creates a record. The source row is inserted (its deferred constraints checked), then, while the
 * source transaction is still open, its overlay values and `created` event are written in a
 * transaction of ours; the source commits first and ours after it (see `writeRecords`). A failed
 * bookkeeping leaves no row behind, so a retry can't duplicate one; a failed insert or source
 * COMMIT leaves no event or overlay value, even under an explicit id a later create reuses, and
 * neither does a replay of the bookkeeping after the record was deleted (see `replay-guard.ts`).
 * `record.created` is announced once both committed. Returns the record (only its id without
 * `records:read`, see `writtenRecords`).
 */
export const createRecord = async (
  workspace: WorkspaceContext,
  input: { object: string; values: Readonly<Record<string, JsonValue>> },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  keyOf(scope);
  assertCan(scope, scope.dto.canInsert, "created");
  const writes = splitValues(scope, input.values, "create");
  const inserted = await writeRecords<AdapterRow, [row: AdapterRow]>(
    scope,
    (beforeCommit) => scope.adapter.insert(scope.binding, writes.columns, { beforeCommit }),
    async (tx, attempt, row) => {
      const recordId = row.id;
      if (!recordId) {
        throw new Error("The inserted record has no id.");
      }
      const deleted = await deletedSinceFirstAttempt(
        tx,
        {
          objectId: scope.object.id,
          organizationId: workspace.organizationId,
          recordIds: [recordId],
        },
        attempt.replayOf,
      );
      if (deleted.has(recordId)) {
        // A replay after the record was deleted: its values and event went with it.
        return [recordId];
      }
      const changes = [
        ...writes.columnTargets.map((target) => ({
          after: row.values[target.columnName] ?? null,
          attributeId: target.id,
          before: null,
        })),
        ...writes.overlay.map(({ target, value }) => ({
          after: value,
          attributeId: target.id,
          before: null,
        })),
      ];
      await writeOverlayRows(
        tx,
        workspace.organizationId,
        scope.object.id,
        overlayWritesOf(scope, recordId, writes),
        { unchangedSince: attempt.replayOf },
      );
      await insertEvent(scope, recordId, "created", changes, tx, attempt.replayOf);
      return [recordId];
    },
  );
  const recordId = inserted.id;
  if (!recordId) {
    throw new Error("The inserted record has no id.");
  }
  void emitWorkspaceEvent({
    name: "record.created",
    payload: { object: scope.dto, recordId },
    workspace,
  });
  return { record: await writtenRecord(scope, recordId) };
};

/**
 * Canonical ids for records of an object, in the order given and without duplicates; NOT_FOUND
 * for an id with no record. For ids that arrive from outside the record service (action
 * targets). It checks no scope itself: whether an id exists is record data, so callers require
 * `records:read` first (`resolveActionTarget` does).
 */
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

/** One record's validated writes, addressed by its canonical id. */
interface PlannedUpdate {
  recordId: string;
  writes: ValueWrites;
}

const cellKey = (recordId: string, attributeId: string) => `${recordId}\u0000${attributeId}`;

/** A record an update changed, with what changed (for its event and `record.updated`). */
interface ChangedRecord {
  changes: RecordChange[];
  recordId: string;
}

/**
 * The bookkeeping half of `applyUpdates`, in our transaction `tx`: diffs each update against the
 * values before it (`before`: canonical id → the stored row with the written columns; `afterOf`:
 * each column update's row after it), then writes the overlay values and `updated` events.
 * Returns the records that changed. On a replay (`attempt.replayOf`), an overlay value changed
 * since the first attempt started belongs to a later write: it is neither written nor in the
 * event (that write's event has it); column changes still come from the source's rows. A record
 * deleted since gets nothing at all (see `replay-guard.ts`).
 */
const recordUpdates = async (
  tx: DbTransaction,
  scope: RecordScope,
  attempt: BookkeepingAttempt,
  planned: readonly PlannedUpdate[],
  before: ReadonlyMap<string, AdapterRow>,
  afterOf: ReadonlyMap<PlannedUpdate, AdapterRow | undefined>,
): Promise<ChangedRecord[]> => {
  const { organizationId } = scope.workspace;
  const deleted = await deletedSinceFirstAttempt(
    tx,
    {
      objectId: scope.object.id,
      organizationId,
      recordIds: [...new Set(planned.map((update) => update.recordId))],
    },
    attempt.replayOf,
  );
  const current = planned.filter((update) => !deleted.has(update.recordId));
  const attributeIds = [
    ...new Set(current.flatMap((update) => update.writes.overlay.map(({ target }) => target.id))),
  ];
  const recordIds = [...new Set(current.map((update) => update.recordId))];
  const overlayBefore = await loadOverlayRows(
    tx,
    organizationId,
    scope.object.id,
    attributeIds,
    recordIds,
  );
  const superseded =
    attempt.replayOf === null
      ? new Map<string, Set<string>>()
      : await cellsChangedSince(
          tx,
          organizationId,
          scope.object.id,
          attributeIds,
          recordIds,
          attempt.replayOf,
        );

  const rows = new Map(before);
  const cells = new Map<string, JsonValue>();
  const overlayWrites = new Map<string, OverlayWrite>();
  const changed: ChangedRecord[] = [];
  for (const update of current) {
    const beforeRow = rows.get(update.recordId);
    const afterRow = afterOf.get(update) ?? beforeRow;
    if (afterRow) {
      rows.set(update.recordId, afterRow);
    }
    const isCurrent = (attributeId: string) => !superseded.get(update.recordId)?.has(attributeId);
    const overlay = update.writes.overlay.filter(({ target }) => isCurrent(target.id));
    const overlayChanges = overlay.map(({ target, value }) => {
      const key = cellKey(update.recordId, target.id);
      const previous =
        cells.get(key) ?? overlayBefore.get(update.recordId)?.get(target.id)?.value ?? null;
      cells.set(key, value);
      return { after: value, attributeId: target.id, before: previous };
    });
    const changes: RecordChange[] = [
      ...update.writes.columnTargets.map((target) => ({
        after: afterRow?.values[target.columnName] ?? null,
        attributeId: target.id,
        before: beforeRow?.values[target.columnName] ?? null,
      })),
      ...overlayChanges,
    ].filter((change) => !sameValue(change.before, change.after));
    for (const write of overlayWritesOf(scope, update.recordId, update.writes)) {
      if (isCurrent(write.attributeId)) {
        overlayWrites.set(cellKey(write.recordId, write.attributeId), write);
      }
    }
    if (changes.length > 0) {
      changed.push({ changes, recordId: update.recordId });
    }
  }

  await writeOverlayRows(tx, organizationId, scope.object.id, [...overlayWrites.values()], {
    unchangedSince: attempt.replayOf,
  });
  if (changed.length > 0) {
    await tx.insert(recordEvent).values(
      changed.map(({ changes, recordId }) => ({
        actor: scope.workspace.actor,
        changes,
        kind: "updated" as const,
        objectId: scope.object.id,
        organizationId,
        recordId,
        ...eventDate(attempt),
      })),
    );
  }
  return changed;
};

/**
 * Applies validated updates of one object. Every column update runs in one transaction of the
 * source (each must match exactly one row), so the source's rows change all together or not at
 * all. In that transaction the updated rows' previous values are read under a row lock, and
 * after the updates (and their deferred constraint checks) the overlay values and timeline
 * events are written in a transaction of ours; the source commits first and ours after it (see
 * `writeRecords`). A failed bookkeeping rolls the source back, and a source that fails (a
 * constraint, its COMMIT, a timeout) leaves no event or overlay value behind; no other writer's
 * change is ever undone. Each event's `before` is the value the update replaced. Updates that only
 * write overlay values just run our transaction. Then `record.updated` is announced for each
 * record that changed. Updates of the same record apply in order.
 */
const applyUpdates = async (scope: RecordScope, planned: readonly PlannedUpdate[]) => {
  const columnUpdates = planned.filter((update) => hasColumnWrites(update.writes));
  let changed: ChangedRecord[] = [];
  if (columnUpdates.length === 0) {
    // Our timeouts surface as the write timing out (GATEWAY_TIMEOUT), as on the two-phase path.
    changed = await run(scope, () =>
      bookkeepingTransaction(
        (tx) => recordUpdates(tx, scope, { replayOf: null }, planned, new Map(), new Map()),
        { workspaceId: scope.workspace.organizationId },
      ),
    );
  } else {
    await writeRecords<AdapterRow[], [rows: AdapterRow[], before: ReadonlyMap<string, AdapterRow>]>(
      scope,
      (beforeCommit) =>
        scope.adapter.updateMany(
          scope.binding,
          columnUpdates.map((update) => ({
            recordId: update.recordId,
            values: update.writes.columns,
          })),
          { beforeCommit },
        ),
      async (tx, attempt, rows, before) => {
        const afterOf = new Map(columnUpdates.map((update, index) => [update, rows[index]]));
        changed = await recordUpdates(tx, scope, attempt, planned, before, afterOf);
        return [...new Set(planned.map((update) => update.recordId))];
      },
    );
  }
  for (const { changes, recordId } of changed) {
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

/**
 * Validates and applies updates of one object (see `applyUpdates`): every value is checked and
 * every record looked up before anything is written, so a bad value or NOT_FOUND for a missing
 * record changes nothing. Returns the canonical id of each updated record, in order.
 */
const updateAll = async (
  scope: RecordScope,
  updates: readonly { recordId: string; values: Readonly<Record<string, JsonValue>> }[],
) => {
  const planned = updates.map((update) => {
    checkRecordId(scope, update.recordId);
    return { recordId: update.recordId, writes: splitValues(scope, update.values, "update") };
  });
  if (planned.some((update) => hasColumnWrites(update.writes))) {
    assertCan(scope, scope.dto.canUpdate, "edited");
  }
  const rows = await lookUpRows(
    scope,
    planned.map((update) => update.recordId),
    [],
  );
  const canonical = planned.map((update) => {
    const row = rows.get(update.recordId);
    if (!row) {
      throw missingRecord(scope, update.recordId);
    }
    return { recordId: row.id, writes: update.writes };
  });
  await applyUpdates(scope, canonical);
  return canonical.map((update) => update.recordId);
};

/**
 * Updates one record (by any id that matches it); returns it under its canonical id (only the id
 * without `records:read`, see `writtenRecords`).
 */
export const updateRecord = async (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string; values: Readonly<Record<string, JsonValue>> },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  const [recordId = input.recordId] = await updateAll(scope, [input]);
  return { record: await writtenRecord(scope, recordId) };
};

/**
 * Several updates of one object (grid paste, bulk edit). Every value is validated and every
 * record looked up first; the source's rows then change in one transaction, so a constraint
 * failure on any row (deferred ones included) changes none. The overlay values and activity are
 * prepared in our transaction before the source commits and committed after it, so a failure on
 * either side changes nothing on the other (see `applyUpdates`). Returns the records in the order
 * of the updates (only their ids without `records:read`).
 */
export const updateRecords = async (
  workspace: WorkspaceContext,
  input: {
    object: string;
    updates: readonly { recordId: string; values: Readonly<Record<string, JsonValue>> }[];
  },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  const recordIds = await updateAll(scope, input.updates);
  return { records: await writtenRecords(scope, recordIds) };
};

/**
 * Deletes records by id. Their overlay values and `deleted` events are prepared in our
 * transaction inside the source's delete transaction and committed after it (see
 * `writeRecords`): a failure saving them deletes nothing at the source, and a failed source
 * delete keeps every overlay value. A replay of an earlier write of these records never brings
 * their values back (see `replay-guard.ts`). `record.deleted` is announced for the records it
 * removed.
 */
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
  let removed: readonly string[] = [];
  const deleted = await writeRecords<number, [recordIds: string[]]>(
    scope,
    (beforeCommit) => scope.adapter.delete(scope.binding, recordIds, { beforeCommit }),
    async (tx, attempt, deletedIds) => {
      removed = deletedIds;
      if (deletedIds.length === 0) {
        return [];
      }
      // A replay of an earlier write of these records waits for this to commit, or this for it,
      // and then leaves the deleted records alone (see `replay-guard.ts`).
      await lockRecordBookkeeping(tx, {
        objectId: scope.object.id,
        organizationId: workspace.organizationId,
        recordIds: deletedIds,
      });
      await deleteOverlayRows(tx, workspace.organizationId, scope.object.id, deletedIds, {
        unchangedSince: attempt.replayOf,
      });
      await tx.insert(recordEvent).values(
        deletedIds.map((recordId) => ({
          actor: workspace.actor,
          changes: [],
          kind: "deleted" as const,
          objectId: scope.object.id,
          organizationId: workspace.organizationId,
          recordId,
          ...eventDate(attempt),
        })),
      );
      return deletedIds;
    },
  );
  if (removed.length > 0) {
    void emitWorkspaceEvent({
      name: "record.deleted",
      payload: { object: scope.dto, recordIds: [...removed] },
      workspace,
    });
  }
  return { deleted };
};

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
  return toStorableProvenance({
    ...cell.provenance,
    actor: cell.provenance.actor ?? workspace.actor,
  });
};

/**
 * One write per cell: a later write for the same cell overrides the fields it sets (`undefined`
 * value or provenance keeps the earlier write's).
 */
const mergeCellWrites = (writes: readonly OverlayWrite[]) => {
  const merged = new Map<string, OverlayWrite>();
  for (const write of writes) {
    const key = cellKey(write.recordId, write.attributeId);
    const earlier = merged.get(key);
    merged.set(
      key,
      earlier
        ? {
            ...write,
            provenance: write.provenance === undefined ? earlier.provenance : write.provenance,
            value: write.value === undefined ? earlier.value : write.value,
          }
        : write,
    );
  }
  return [...merged.values()];
};

/**
 * The stored rows cell writes go under (see `lookUpRows`). Status-only writes — a job marking
 * cells queued, running or failed — don't depend on the source: when it can't be reached or
 * times out, they are written under the ids as given, which come from the record service and so
 * are canonical. Otherwise cells reaching e.g. "failed" during an outage would stay "running".
 */
const cellRecordRows = async (scope: RecordScope, writes: readonly OverlayWrite[]) => {
  const recordIds = writes.map((write) => write.recordId);
  try {
    return await lookUpRows(scope, recordIds, []);
  } catch (error) {
    const statusOnly = writes.every((write) => write.value === undefined);
    if (!statusOnly || !isSourceUnavailable(error)) {
      throw error;
    }
    console.warn(
      `[records] ${scope.object.labelPlural} (${scope.object.id}): the source is unavailable; writing cell status under the ids as given`,
      error,
    );
    return new Map(recordIds.map((id): [string, StoredRow] => [id, { id, values: {} }]));
  }
};

/**
 * Writes overlay cells (status, value, provenance) — how AI and plugin attributes report work.
 * Provenance always names an actor (the caller's, unless given). Values are validated like any
 * write; error and provenance text is cleaned to what jsonb can store (NUL dropped, lone
 * surrogates replaced by U+FFFD) rather than refused. A cell reaching `done` with a
 * new value adds an `enriched` event to its record's timeline. Cells are stored under each
 * record's canonical id; cells of records that no longer exist are dropped (the writer listed
 * them a moment ago). No `record.updated` is announced, so enrichment can't trigger itself.
 *
 * With `onlyIfStatus` (status-only writes; BAD_REQUEST otherwise), each cell is written only if
 * its stored status is one of those at that moment, atomically: a cell another run finished
 * meanwhile keeps its result, and a cell with no stored value is not created. No events.
 */
export const setRecordCells = async (
  workspace: WorkspaceContext,
  input: { cells: readonly CellWrite[]; object: string; onlyIfStatus?: readonly CellStatus[] },
) => {
  assertScope(workspace, "records:write");
  const { onlyIfStatus } = input;
  if (onlyIfStatus && input.cells.some((cell) => cell.value !== undefined)) {
    throw badRequest(
      "onlyIfStatus only changes a cell's status: leave out every cell's value, or drop onlyIfStatus.",
    );
  }
  const scope = await openScope(workspace, input.object);
  const requested = input.cells.map((cell): OverlayWrite => {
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
      // Errors and provenance carry model or web text: cleaned to what we can store, not refused.
      error: cell.error === undefined || cell.error === null ? null : toStorableText(cell.error),
      provenance: cellProvenance(cell, workspace),
      recordId: cell.recordId,
      status: cell.status,
      value,
    };
  });
  const rows = await cellRecordRows(scope, requested);
  // Cells go under canonical ids; cells of records that no longer exist are dropped.
  const writes = mergeCellWrites(
    requested.flatMap((write) => {
      const row = rows.get(write.recordId);
      return row ? [{ ...write, recordId: row.id }] : [];
    }),
  );
  if (onlyIfStatus) {
    await updateOverlayStatusIf(
      db,
      workspace.organizationId,
      scope.object.id,
      writes,
      onlyIfStatus,
    );
    return;
  }
  const before = await loadOverlayRows(
    db,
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
 * Label search through the adapter: a case-insensitive match on the label column's text (so
 * number, date and boolean labels match too: "2020" finds 2020-05-01), or free-text search across
 * text columns when the object has no column label (results are then labelled by id).
 */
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
    scope.adapter.list({
      cursor: null,
      filter: null,
      limit,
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

/**
 * Records on other objects that reference this one, grouped by referencing attribute. Only
 * references whose target columns are this object's key count (their values are record ids);
 * references whose columns no longer exist on either side are skipped.
 */
export const relatedRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string },
): Promise<{ related: RelatedRecords[] }> => {
  assertScope(workspace, "records:read");
  const scope = await openScope(workspace, input.object);
  const { record } = await fetchRecord(scope, input.recordId);
  const liveColumns = new Set(scope.binding.columns.map((column) => column.column));
  const related: RelatedRecords[] = [];
  for (const reference of await inverseReferences(workspace.organizationId, scope.object.id)) {
    const mapping = reference.config.reference;
    if (
      !reference.columnName ||
      mapping?.columns.length !== 1 ||
      !isKeyOf(scope, mapping.targetColumns) ||
      !mapping.targetColumns.every((column) => liveColumns.has(column))
    ) {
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
          {
            column: owning.columnName,
            kind: "column" as const,
            operator: "eq" as const,
            value: record.id,
          },
        ],
        join: "and" as const,
      },
      object: owner.binding,
      search: null,
      timeZone: DEFAULT_TIME_ZONE,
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
  const { record } = await fetchRecord(scope, input.recordId);
  const [row] = await db
    .insert(recordEvent)
    .values({
      actor: workspace.actor,
      changes: [],
      kind: "comment",
      message: input.message,
      objectId: scope.object.id,
      organizationId: workspace.organizationId,
      recordId: record.id,
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the comment returned no row.");
  }
  return { event: toRecordEvent(row) };
};
