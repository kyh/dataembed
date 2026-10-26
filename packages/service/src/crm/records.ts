/**
 * The record service — the one path to records for the API routers, plugins, the copilot and MCP.
 *
 * It resolves attribute ids to columns (and overlay attributes to `record_value` rows), validates
 * writes through the field-type registry, calls the object's data-source adapter, merges overlay
 * values and cell state into rows, resolves reference labels, and records every change on the
 * record's timeline (`record_event`) with the acting principal. Customer rows are never copied
 * into our database.
 */
import { createHash, randomUUID } from "node:crypto";

import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { CellStatus, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  ListRecordsInput,
  RecordPage,
  RecordSearchResult,
  ReferenceLabels,
  RelatedRecords,
  WriteWarning,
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
import { assertWritableRecordId, decodeRecordId } from "../datasource/record-id";
import { emitWorkspaceEvent } from "../plugins/events";
import { resolveFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope, hasScope } from "../workspace/workspace-context";
import { adapterForDataSource } from "./adapters";
import type { BookkeepingOutcome } from "./bookkeeping";
import {
  BOOKKEEPING_BUDGET_MS,
  MAX_CELLS_PER_WRITE,
  notSaved,
  runBookkeeping,
  seqInSource,
  takeSeq,
  updateCellStatusIf,
  within,
} from "./bookkeeping";
import type {
  BookkeepingPlan,
  ChangedRecord,
  PlanBase,
  PlanKind,
  PlannedRecordUpdate,
  WriteSeq,
} from "./bookkeeping-plan";
import {
  createdPlan,
  deletedPlan,
  enrichedPlan,
  mergeCellWrites,
  updatedPlan,
} from "./bookkeeping-plan";
import { loadWorkspaceObject } from "./bootstrap";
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
import type { OverlayWrite } from "./overlay";
import { loadOverlayRows, overlayCondition, toCellMeta } from "./overlay";
import { toStorableProvenance, toStorableText } from "./storable-text";
import { requireObjectView } from "./views";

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

/**
 * Validates a record id a write names against the object's key (arity, JSON shape) and the
 * longest id records can be written under (`MAX_RECORD_ID_BYTES`).
 */
const checkRecordId = (scope: RecordScope, recordId: string) => {
  try {
    decodeRecordId(recordId, keyOf(scope).length);
    assertWritableRecordId(recordId);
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

/** How long a write waits to read its records back before returning their ids only. */
export const READ_BACK_DEADLINE_MS = 5000;

/** Names the object in logs, e.g. `People (<object id>)`. */
const labelOf = (scope: RecordScope) => `${scope.object.labelPlural} (${scope.object.id})`;

/**
 * The records a write returns, in order: as stored, or — for a caller without `records:read` —
 * only their canonical ids (nothing is read), so a write-only key can't read records through
 * writes. The write committed before this runs, so it never fails or holds up the write: a
 * record it can't read back (deleted meanwhile, the read failed, or it took longer than
 * `READ_BACK_DEADLINE_MS`, as when our database stopped answering) comes back as its id alone.
 */
const writtenRecords = async (scope: RecordScope, recordIds: readonly string[]) => {
  if (!hasScope(scope.workspace, "records:read")) {
    return recordIds.map(idOnly);
  }
  try {
    const { records } = await within(
      fetchRecords(scope, recordIds),
      READ_BACK_DEADLINE_MS,
      "Reading the written records back",
    );
    const byId = new Map(records.map((record) => [record.id, record]));
    return recordIds.map((recordId) => byId.get(recordId) ?? idOnly(recordId));
  } catch (error) {
    console.warn(`[records] ${labelOf(scope)}: couldn't read written records back`, error);
    return recordIds.map(idOnly);
  }
};

const writtenRecord = async (scope: RecordScope, recordId: string) => {
  const [record = idOnly(recordId)] = await writtenRecords(scope, [recordId]);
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

/**
 * Refuses a write that sets more overlay cells than one bookkeeping transaction books in time
 * (`MAX_CELLS_PER_WRITE`), before anything is written.
 */
const assertCellCount = (count: number) => {
  if (count > MAX_CELLS_PER_WRITE) {
    throw badRequest(
      `This write sets ${count.toLocaleString("en-US")} values of fields stored in dataembed (AI, plugin and added fields); one write can set at most ${MAX_CELLS_PER_WRITE.toLocaleString("en-US")}. Split it into smaller writes.`,
    );
  }
};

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

/**
 * What every plan of a write shares, ordered by the `seq` a write with a source part took in its
 * source transaction (`seqInSource`, also its floor), or, for one without, by the `seq` it takes
 * when it books, with the floor it took before looking its records up (see `bookkeeping.ts`).
 */
const planBase = (
  scope: RecordScope,
  order: { floor: WriteSeq } | { source: WriteSeq },
): PlanBase => ({
  actor: scope.workspace.actor,
  floorSeq: "source" in order ? order.source.seq : order.floor.seq,
  objectId: scope.object.id,
  organizationId: scope.workspace.organizationId,
  sourceSeq: "source" in order ? order.source : null,
  writeId: randomUUID(),
});

/**
 * The floor of a write without a source part, taken before its lookup of the source proves its
 * records exist (see `bookkeeping.ts`); failing, the write fails with nothing saved.
 */
const takeFloor = () => takeSeq("Taking the write's floor", BOOKKEEPING_BUDGET_MS);

/** What a write's bookkeeping covers, for its warning when it doesn't fully land. */
interface Covered {
  /** Overlay attributes it sets values of. */
  attributeIds: string[];
  kind: PlanKind;
  recordIds: string[];
}

const overlayAttributeIds = (writes: readonly ValueWrites[]) => [
  ...new Set(writes.flatMap((write) => write.overlay.map(({ target }) => target.id))),
];

/**
 * The warning for a write with a source part whose bookkeeping didn't fully land (none when it
 * did): it failed, or a delete the source applied after the write removed some of its records,
 * and with them its cells. (A write without a source part fails when its bookkeeping does.)
 */
const writeWarning = (
  scope: RecordScope,
  covered: Covered,
  outcome: BookkeepingOutcome,
): WriteWarning | null => {
  const source = scope.source.name;
  if (!outcome.ok) {
    if (covered.kind === "deleted") {
      return {
        attributeIds: [],
        code: "NOT_RECORDED",
        message: `Deleted from ${source}, but the deletion wasn't recorded in its activity. Its field values may come back if the id is used again.`,
        recordIds: covered.recordIds,
      };
    }
    return {
      attributeIds: covered.attributeIds,
      code: "NOT_RECORDED",
      message:
        covered.attributeIds.length > 0
          ? `Saved to ${source}, but its activity and field values weren't recorded.`
          : `Saved to ${source}, but its activity wasn't recorded.`,
      recordIds: covered.recordIds,
    };
  }
  if (outcome.dropped.length === 0) {
    return null;
  }
  return {
    attributeIds: [...new Set(outcome.dropped.map((cell) => cell.attributeId))],
    code: "NOT_RECORDED",
    message: `Saved to ${source}, but some field values weren't kept: the record was deleted at the same time.`,
    recordIds: [...new Set(outcome.dropped.map((cell) => cell.recordId))],
  };
};

/** `{ warning }` when there is one, else nothing (so results keep their shape). */
const withWarning = (warning: WriteWarning | null) => (warning ? { warning } : {});

/**
 * Books a write whose source change committed at `committedAt` (see `bookkeeping.ts`). From the
 * COMMIT on, the write stands, so this never rejects: building the plan or booking it failing
 * becomes the write's warning (and is logged), never an error a caller would retry, applying the
 * write twice. Returns the plan too (null when it couldn't be built).
 */
const bookCommitted = async (
  scope: RecordScope,
  covered: Covered,
  buildPlan: () => BookkeepingPlan,
  committedAt: number,
) => {
  let plan: BookkeepingPlan | null = null;
  let outcome: BookkeepingOutcome;
  try {
    plan = buildPlan();
    outcome = await runBookkeeping(plan, {
      label: labelOf(scope),
      sourceWritten: true,
      startedAt: committedAt,
    });
  } catch (error) {
    console.error(`[records] ${labelOf(scope)}: saved to the source, bookkeeping failed`, {
      cause: error,
      recordIds: covered.recordIds,
    });
    outcome = { cause: error, ok: false, timedOut: false };
  }
  return { outcome, plan, warning: writeWarning(scope, covered, outcome) };
};

/** Announces `record.updated` for each record that changed. */
const announceUpdates = (scope: RecordScope, changed: readonly ChangedRecord[]) => {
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
 * Creates a record. Once validated, the source row is inserted, the write takes its `seq` in the
 * same transaction (`seqInSource`: a write our database can't order rolls back, so nothing is
 * written anywhere), and it commits in the source's own transaction; then its overlay values and
 * `created` event are booked in ours (see `bookkeeping.ts`). A failed insert or source COMMIT
 * books nothing, so nothing is left under an explicit id a later create reuses; the create also
 * clears what an earlier record of that id left behind. After the COMMIT the call never fails:
 * bookkeeping that doesn't land (or cells a delete at the same time removed) comes back as
 * `warning`, since a retry would create the record twice. `record.created` is announced, and the
 * record returned (only its id without `records:read`, or when it can't be read back in time:
 * see `writtenRecords`).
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
  assertCellCount(writes.overlay.length);
  const order = seqInSource();
  const inserted = await run(scope, () =>
    scope.adapter.insert(scope.binding, writes.columns, order),
  );
  const committedAt = Date.now();
  const recordId = inserted.id;
  if (recordId === null) {
    // Unreachable: the adapter rolls back an insert into a keyed object that returns no id.
    throw new Error("The inserted record has no id.");
  }
  const { warning } = await bookCommitted(
    scope,
    { attributeIds: overlayAttributeIds([writes]), kind: "created", recordIds: [recordId] },
    () =>
      createdPlan(
        planBase(scope, { source: order.seq() }),
        recordId,
        writes.columnTargets.map((target) => ({
          after: inserted.values[target.columnName] ?? null,
          attributeId: target.id,
        })),
        overlayWritesOf(scope, recordId, writes),
      ),
    committedAt,
  );
  void emitWorkspaceEvent({
    name: "record.created",
    payload: { object: scope.dto, recordId },
    workspace,
  });
  return { record: await writtenRecord(scope, recordId), ...withWarning(warning) };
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
interface CanonicalUpdate {
  recordId: string;
  writes: ValueWrites;
}

const toPlannedUpdate = (scope: RecordScope, update: CanonicalUpdate): PlannedRecordUpdate => ({
  cells: overlayWritesOf(scope, update.recordId, update.writes),
  columns: update.writes.columnTargets.map((target) => ({
    attributeId: target.id,
    column: target.columnName,
  })),
  recordId: update.recordId,
});

/** Canonical ids for the updates' records, in order; NOT_FOUND for one with no record. */
const canonicalUpdates = async (
  scope: RecordScope,
  planned: readonly { recordId: string; writes: ValueWrites }[],
): Promise<CanonicalUpdate[]> => {
  const rows = await lookUpRows(
    scope,
    planned.map((update) => update.recordId),
    [],
  );
  return planned.map((update) => {
    const row = rows.get(update.recordId);
    if (!row) {
      throw missingRecord(scope, update.recordId);
    }
    return { recordId: row.id, writes: update.writes };
  });
};

/**
 * Validates and applies updates of one object; returns the canonical id of each updated record,
 * in order, and the warning when bookkeeping didn't fully land. Every value is checked and every
 * record looked up before anything is written, so a bad value or NOT_FOUND changes nothing.
 *
 * With any column value, the source's `updateMany` updates every record in one transaction (each
 * update must match one row, an overlay-only one included, so all apply or none), reading the
 * rows before under a row lock, so each change's before is the value it replaced; the write
 * takes its `seq` in that transaction, under those locks (`seqInSource`). The overlay values and
 * one `updated` event per record are booked after the COMMIT; from there on it never fails (see
 * `createRecord`). An update that only writes overlay values has no source part: it takes its
 * floor before looking its records up and its `seq` when it books; when its bookkeeping fails,
 * nothing was saved and it fails (GATEWAY_TIMEOUT or SERVICE_UNAVAILABLE), and when a delete
 * removed one of its records after the lookup, it books nothing and fails NOT_FOUND, as its source
 * part would have. `record.updated` is announced for each record that changed (with only its
 * column changes when bookkeeping failed).
 */
const updateAll = async (
  scope: RecordScope,
  updates: readonly { recordId: string; values: Readonly<Record<string, JsonValue>> }[],
) => {
  const planned = updates.map((update) => {
    checkRecordId(scope, update.recordId);
    return { recordId: update.recordId, writes: splitValues(scope, update.values, "update") };
  });
  const attributeIds = overlayAttributeIds(planned.map((update) => update.writes));
  assertCellCount(planned.reduce((count, update) => count + update.writes.overlay.length, 0));
  if (!planned.some((update) => hasColumnWrites(update.writes))) {
    const acceptedAt = Date.now();
    const floor = await takeFloor();
    const canonical = await canonicalUpdates(scope, planned);
    const recordIds = canonical.map((update) => update.recordId);
    const outcome = await runBookkeeping(
      updatedPlan(
        planBase(scope, { floor }),
        canonical.map((update) => toPlannedUpdate(scope, update)),
        null,
      ),
      { label: labelOf(scope), sourceWritten: false, startedAt: acceptedAt },
    );
    if (!outcome.ok) {
      throw notSaved(outcome.cause);
    }
    const [gone] = outcome.gone;
    if (gone !== undefined) {
      throw missingRecord(scope, gone);
    }
    announceUpdates(scope, outcome.changed);
    return { recordIds, warning: null };
  }
  assertCan(scope, scope.dto.canUpdate, "edited");
  const canonical = await canonicalUpdates(scope, planned);
  const recordIds = canonical.map((update) => update.recordId);
  const order = seqInSource();
  const written = await run(scope, () =>
    scope.adapter.updateMany(
      scope.binding,
      canonical.map((update) => ({ recordId: update.recordId, values: update.writes.columns })),
      order,
    ),
  );
  const committedAt = Date.now();
  const { outcome, plan, warning } = await bookCommitted(
    scope,
    { attributeIds, kind: "updated", recordIds: [...new Set(recordIds)] },
    () =>
      updatedPlan(
        planBase(scope, { source: order.seq() }),
        canonical.map((update) => toPlannedUpdate(scope, update)),
        written,
      ),
    committedAt,
  );
  announceUpdates(
    scope,
    outcome.ok
      ? outcome.changed
      : (plan?.records ?? []).flatMap(({ columnChanges, recordId }) =>
          columnChanges.length > 0 ? [{ changes: columnChanges, recordId }] : [],
        ),
  );
  return { recordIds, warning };
};

/**
 * Updates one record (by any id that matches it); returns it under its canonical id (only the id
 * without `records:read` or when it can't be read back in time, see `writtenRecords`), with
 * `warning` when its bookkeeping didn't fully land (see `updateAll`).
 */
export const updateRecord = async (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string; values: Readonly<Record<string, JsonValue>> },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  const {
    recordIds: [recordId = input.recordId],
    warning,
  } = await updateAll(scope, [input]);
  return { record: await writtenRecord(scope, recordId), ...withWarning(warning) };
};

/**
 * Several updates of one object (grid paste, bulk edit). Every value is validated and every
 * record looked up first; the source's rows then change in one transaction, so a constraint
 * failure on any row (deferred ones included) changes none, and the bookkeeping follows the
 * COMMIT (see `updateAll`). Returns the records in the order of the updates (only their ids
 * without `records:read` or when they can't be read back in time, see `writtenRecords`), with
 * `warning` when the bookkeeping didn't fully land.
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
  const { recordIds, warning } = await updateAll(scope, input.updates);
  return { records: await writtenRecords(scope, recordIds), ...withWarning(warning) };
};

/**
 * Deletes records by id. The ids are checked against the source first; the source's delete
 * returns the rows it removed and takes the write's `seq` in its transaction, after the DELETE
 * (`seqInSource`). Every write the source applied to those rows before has a lower `seq`, and
 * every write without a source part that found them before has a lower floor, so the delete's
 * bookkeeping (one `deleted` event per record, and the removal of their overlay values and of
 * those writes' later events) wins over it, however late that write books: no value of the
 * deleted record comes back, nothing is listed after "deleted", and a record that reuses the id
 * inherits nothing. A delete that removed nothing books nothing. From the COMMIT on it never
 * fails: bookkeeping that doesn't land comes back as `warning`. `record.deleted` is announced for
 * the records it removed.
 */
export const deleteRecords = async (
  workspace: WorkspaceContext,
  input: { object: string; recordIds: readonly string[] },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  const key = keyOf(scope);
  assertCan(scope, scope.dto.canDelete, "deleted");
  for (const recordId of input.recordIds) {
    checkRecordId(scope, recordId);
  }
  const existing = await run(scope, () =>
    scope.adapter.getMany(scope.binding, [...new Set(input.recordIds)], key),
  );
  const recordIds = existing.flatMap((row) => (row.id ? [row.id] : []));
  if (recordIds.length === 0) {
    return { deleted: 0 };
  }
  const order = seqInSource();
  const removed = await run(scope, () => scope.adapter.delete(scope.binding, recordIds, order));
  const committedAt = Date.now();
  if (removed.count === 0) {
    return { deleted: 0 };
  }
  const { warning } = await bookCommitted(
    scope,
    { attributeIds: [], kind: "deleted", recordIds: removed.recordIds },
    () => deletedPlan(planBase(scope, { source: order.seq() }), removed.recordIds),
    committedAt,
  );
  if (removed.recordIds.length > 0) {
    void emitWorkspaceEvent({
      name: "record.deleted",
      payload: { object: scope.dto, recordIds: removed.recordIds },
      workspace,
    });
  }
  return { deleted: removed.count, ...withWarning(warning) };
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

/** The writes under each record's canonical id; cells of records that no longer exist dropped. */
const canonicalCellWrites = async (scope: RecordScope, requested: readonly OverlayWrite[]) => {
  const rows = await cellRecordRows(scope, requested);
  return mergeCellWrites(
    requested.flatMap((write) => {
      const row = rows.get(write.recordId);
      return row ? [{ ...write, recordId: row.id }] : [];
    }),
  );
};

/**
 * Writes overlay cells (status, value, provenance) — how AI and plugin attributes report work.
 * Provenance always names an actor (the caller's, unless given). Values are validated like any
 * write; error and provenance text is cleaned to what jsonb can store (NUL dropped, lone
 * surrogates replaced by U+FFFD) rather than refused. A cell reaching `done` with a new value or
 * status adds an `enriched` event to its record's timeline. Cells are stored under each record's
 * canonical id; cells of records that no longer exist are dropped, those of records a delete
 * removes after the lookup included (see `bookkeeping.ts`: the write takes a floor before the
 * lookup). The write has no source part: it takes its `seq` when it books, so it lands over every
 * value booked before it, and when the bookkeeping fails nothing was saved and it fails
 * (GATEWAY_TIMEOUT or SERVICE_UNAVAILABLE). A status-only write gets one attempt: a retry could land a stale status
 * over a newer one. No
 * `record.updated` is announced, so enrichment can't trigger itself. A write of more than
 * `MAX_CELLS_PER_WRITE` cells is refused (BAD_REQUEST) before anything is written.
 *
 * With `onlyIfStatus` (status-only writes; BAD_REQUEST otherwise), each cell is written only if
 * its stored status is one of those at that moment, atomically (`updateCellStatusIf`: one
 * attempt under the records' keys, so it waits for a write of the same cells instead of
 * deadlocking with it, and fails like the writes above): a cell another run finished meanwhile
 * keeps its result, and a cell with no stored value is not created. No events.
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
  if (requested.length === 0) {
    return;
  }
  assertCellCount(requested.length);
  if (onlyIfStatus) {
    await updateCellStatusIf(
      workspace.organizationId,
      scope.object.id,
      await canonicalCellWrites(scope, requested),
      onlyIfStatus,
    );
    return;
  }
  const acceptedAt = Date.now();
  const floor = await takeFloor();
  const writes = await canonicalCellWrites(scope, requested);
  if (writes.length === 0) {
    return;
  }
  const outcome = await runBookkeeping(enrichedPlan(planBase(scope, { floor }), writes), {
    label: labelOf(scope),
    once: writes.every((write) => write.value === undefined),
    sourceWritten: false,
    startedAt: acceptedAt,
  });
  if (!outcome.ok) {
    throw notSaved(outcome.cause);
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
    .orderBy(desc(recordEvent.seq))
    .limit(input.limit);
  return { events: rows.map(toRecordEvent) };
};

/**
 * Adds a comment to a record's timeline, after everything on it so far: the next `seq`, dated
 * when it was taken (`takeSeq`), as a write's events are, so times follow `seq` order.
 */
export const commentOnRecord = async (
  workspace: WorkspaceContext,
  input: { message: string; object: string; recordId: string },
) => {
  assertScope(workspace, "records:write");
  const scope = await openScope(workspace, input.object);
  const { record } = await fetchRecord(scope, input.recordId);
  const { at, seq } = await takeSeq("Taking the comment's seq", BOOKKEEPING_BUDGET_MS);
  const [row] = await db
    .insert(recordEvent)
    .values({
      actor: workspace.actor,
      changes: [],
      createdAt: sql`${at}::timestamptz`,
      kind: "comment",
      message: input.message,
      objectId: scope.object.id,
      organizationId: workspace.organizationId,
      recordId: record.id,
      seq,
    })
    .returning();
  if (!row) {
    throw new Error("Inserting the comment returned no row.");
  }
  return { event: toRecordEvent(row) };
};
