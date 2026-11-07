/**
 * The record service — the one path to records for the API routers, plugins, the copilot and MCP.
 *
 * It resolves attribute ids to columns (and overlay attributes to `record_value` rows), validates
 * writes through the field-type registry, reads and writes the object's data source, merges overlay
 * values and cell state into rows, resolves reference labels, and records every change on the
 * record's timeline (`record_event`) with the acting principal. Customer rows are never copied
 * into our database.
 */
import { createHash, randomUUID } from "node:crypto";

import { ORPCError } from "@orpc/server";
import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import { isColumnAttribute } from "@repo/contract/crm/attribute-schema";
import type { FilterGroup, SortItem } from "@repo/contract/crm/filter-schema";
import type { CellStatus, CellWrite, JsonValue, RecordRow } from "@repo/contract/crm/value-schema";
import { cellWriteSchema } from "@repo/contract/crm/value-schema";
import type { CrmObject } from "@repo/contract/object/object-schema";
import { MAX_CREATE_RECORDS } from "@repo/contract/record/record-schema";
import type {
  ListRecordsInput,
  RecordPage,
  RecordSearchResult,
  ReferenceLabels,
  RelatedRecords,
  WriteWarning,
  WrittenRecord,
} from "@repo/contract/record/record-schema";
import { listSome, pluralNoun } from "@repo/contract/text";
import { and, desc, eq, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { attribute, recordEvent, recordValue } from "@repo/db/drizzle-schema";

import { DataSourceError } from "../datasource/errors";
import type { SourceHandle } from "../datasource/handle";
import { isDatabaseUnavailable } from "../datasource/postgres/driver-error";
import { escapeLike, LIKE_ESCAPE } from "../datasource/postgres/sql";
import type {
  DeletedRows,
  InsertedRow,
  UpdatedRows,
  WriteContext,
} from "../datasource/postgres/writer";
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
import { registeredFieldType } from "../plugins/registry";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope } from "../workspace/workspace-context";
import { announceBooked } from "./announcements";
import {
  BOOKKEEPING_BUDGET_MS,
  MAX_CELLS_PER_WRITE,
  notSaved,
  recordIntent,
  runBookkeeping,
  takeSeq,
  updateCellStatusIf,
  within,
} from "./bookkeeping";
import type {
  BookkeepingPlan,
  PlanBase,
  PlannedRecordUpdate,
  WritePlan,
  WriteSeq,
} from "./bookkeeping-plan";
import {
  commentPlan,
  createdPlan,
  deletedPlan,
  enrichedPlan,
  isEmptyPlan,
  mergeCellWrites,
  planValueAttributeIds,
  updatedPlan,
} from "./bookkeeping-plan";
import type { WriteMode } from "./capabilities";
import { isLive, isSortable, valueWriteRefusal } from "./capabilities";
import type { AttributeRow, DataSourceRow, ObjectRow } from "./dto";
import { toAttribute, toCrmObject, toRecordEvent } from "./dto";
import type { ColumnAttribute } from "./errors";
import {
  badRequest,
  badValue,
  databaseUnavailable,
  forbidden,
  notFound,
  toClientError,
} from "./errors";
import type { RegisteredFieldType } from "./field-types";
import { parseFieldValue } from "./field-types";
import { assertConditionAllowed } from "./filter-operators";
import type { ColumnAttributeRow, LoadObjectRows } from "./metadata";
import {
  bindingOf,
  findAttribute,
  loadObjectSchema,
  noSuchAttribute,
  requireObjectRow,
  resolveAttribute,
  resolveAttributes,
  resolveKeyedAttributes,
  sameColumns,
} from "./metadata";
import type { OverlayWrite } from "./overlay";
import { loadOverlayRows, overlayCondition, toCellMeta } from "./overlay";
import { openSource } from "./sources";
import { toStorableProvenance, toStorableText } from "./storable-text";
import { objectViewConfig, requireViewRow } from "./views";
import type { WriteLogEntry } from "./write-failures";
import { logWriteFailure, objectLogName } from "./write-failures";

/** Total counts stop at this many records (`exact: false` beyond). */
const RECORD_COUNT_CAP = 10_000;
/** A count's own budget: past it, the page comes back without a total. */
const COUNT_TIMEOUT_MS = 5000;
const DEFAULT_LIMIT = 50;
const SEARCH_COLUMN_LIMIT = 20;
const RELATED_REFERENCE_LIMIT = 20;
const RELATED_ROW_LIMIT = 20;
/** Date filters run in UTC unless the caller names the viewer's zone (`records.list`). */
const DEFAULT_TIME_ZONE = "UTC";
const SEARCHABLE_VARIANTS: ReadonlySet<FilterVariant> = new Set(["select", "text"]);

/** An object opened for record work: metadata, binding and its source, opened. */
interface RecordScope {
  attributeOf: ColumnAttribute;
  attributes: AttributeRow[];
  binding: ObjectBinding;
  byId: ReadonlyMap<string, AttributeRow>;
  dto: CrmObject;
  handle: SourceHandle;
  /** The object's label attribute, if it has one. */
  label: AttributeRow | null;
  object: ObjectRow;
  source: DataSourceRow;
  workspace: WorkspaceContext;
}

/**
 * Every record read and write starts here. Bookkeeping a write couldn't finish is swept by the
 * workspace's maintenance tick, which every request and every plugin context fires
 * (`maintainWorkspace`).
 */
const openScope = async (
  workspace: WorkspaceContext,
  ref: string,
  load?: LoadObjectRows,
): Promise<RecordScope> => {
  const {
    attributes,
    dataSource: source,
    object,
  } = await (load ? load(ref) : loadObjectSchema(db, workspace.organizationId, ref));
  const byColumn = new Map(
    attributes.flatMap((row) => (row.columnName ? [[row.columnName, row]] : [])),
  );
  const byId = new Map(attributes.map((row) => [row.id, row]));
  return {
    attributeOf: (columnName) => byColumn.get(columnName) ?? null,
    attributes,
    binding: bindingOf(source, object, attributes),
    byId,
    dto: toCrmObject(object, source),
    handle: openSource(source),
    label: object.labelAttributeId ? (byId.get(object.labelAttributeId) ?? null) : null,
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

const definitionOf = (row: AttributeRow): RegisteredFieldType => {
  const definition = registeredFieldType(row.type);
  if (!definition) {
    throw badRequest(`${row.label} has an unknown type "${row.type}".`);
  }
  return definition;
};

/** The attribute a reference (id, slug or label) names; BAD_REQUEST listing slugs otherwise. */
const requireAttribute = (scope: RecordScope, ref: string) =>
  resolveAttribute(scope.object.labelPlural, scope.attributes, ref);

/**
 * The attributes a read returns: those named (each once), plus the object's label attribute,
 * which always comes back; every live attribute when none are named.
 */
const requestedAttributes = (scope: RecordScope, refs: readonly string[] | undefined) => {
  if (!refs) {
    return scope.attributes.filter(isLive);
  }
  const named = resolveAttributes(scope.object.labelPlural, scope.attributes, refs);
  const { label } = scope;
  return (label && !named.includes(label) ? [...named, label] : named).filter(isLive);
};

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

/**
 * A data-source failure as the caller sees it, as `toClientError` maps it (an outage of our own
 * database behind the workspace database is the source's `unavailable`: SERVICE_UNAVAILABLE). An
 * `ORPCError` (a hook's, an intent that couldn't be recorded) says what happened already and is
 * kept.
 */
const clientErrorOf = (scope: RecordScope, cause: unknown) =>
  toClientError(cause, scope.attributeOf);

/** Runs data-source work, its failures mapped by `clientErrorOf`. */
const run = async <T>(scope: RecordScope, work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    throw clientErrorOf(scope, error);
  }
};

// ─── reading ────────────────────────────────────────────────────────────────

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

/** Source rows → record rows: values keyed by attribute id, overlay values and cell state merged. */
const toRecordRows = async (
  scope: RecordScope,
  rows: readonly SourceRow[],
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
const isKeyOf = (scope: RecordScope, columns: readonly string[] | undefined) =>
  columns !== undefined && sameColumns(scope.binding.primaryKey, columns);

/** Labels of records of one object: `recordId → label`. */
type Labels = ReferenceLabels[string];

/** Labels of the given records of one object. */
const labelsOf = async (target: RecordScope, recordIds: readonly string[]) => {
  const labels: Labels = {};
  const { label } = target;
  if (!label || target.binding.primaryKey === null) {
    return labels;
  }
  if (isColumnAttribute(label)) {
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

/**
 * The source filter for a filter group: column conditions map to their column, overlay
 * conditions are evaluated in our database and pushed down as record-id sets.
 */
const sourceFilterOf = async (
  scope: RecordScope,
  filter: FilterGroup | null,
  query: { now: Date; timeZone: string },
): Promise<SourceFilter | null> => {
  if (!filter || filter.conditions.length === 0) {
    return null;
  }
  // Every condition is checked before any overlay one is evaluated (in parallel, in our database).
  const checked = filter.conditions.map((condition) => {
    const target = requireAttribute(scope, condition.attributeId);
    const { filterVariant } = definitionOf(target);
    assertConditionAllowed(target, filterVariant, condition);
    if (isColumnAttribute(target)) {
      const column: SourceCondition = {
        column: target.columnName,
        kind: "column",
        operator: condition.operator,
        value: condition.value,
      };
      return column;
    }
    if (target.storage !== "overlay") {
      throw badRequest(`${target.label} no longer exists in the source table.`);
    }
    keyOf(scope);
    return {
      condition,
      target: {
        attributeId: target.id,
        filterVariant,
        label: target.label,
        organizationId: scope.workspace.organizationId,
        type: target.type,
      },
    };
  });
  const conditions = await Promise.all(
    checked.map((entry) =>
      "kind" in entry ? entry : overlayCondition(entry.target, entry.condition, query),
    ),
  );
  return {
    conditions: conditions.filter((condition) => condition !== null),
    join: filter.join,
  };
};

const sourceSortsOf = (scope: RecordScope, sorts: readonly SortItem[]): SourceSort[] => {
  if (sorts.length === 0) {
    const created = scope.attributes.find(
      (row) => row.isSystem && row.columnName === "created_at" && isColumnAttribute(row),
    );
    return created?.columnName ? [{ column: created.columnName, direction: "asc" }] : [];
  }
  return sorts.map((sort) => {
    const target = requireAttribute(scope, sort.attributeId);
    if (!isSortable(target)) {
      throw badRequest(
        isColumnAttribute(target)
          ? `${target.label} can't be sorted: ${definitionOf(target).label} fields don't sort.`
          : `${target.label} can't be sorted: only values stored in the table can.`,
      );
    }
    return { column: target.columnName, direction: sort.direction };
  });
};

/** Text-ish column attributes free-text search runs across. */
const searchColumnsOf = (scope: RecordScope) =>
  columnAttributes(scope.attributes)
    .filter((row) => !row.isArray && SEARCHABLE_VARIANTS.has(definitionOf(row).filterVariant))
    .slice(0, SEARCH_COLUMN_LIMIT)
    .map((row) => row.columnName);

type RowsQuery = Pick<ListQuery, "filter" | "now" | "search" | "timeZone">;
type PageQuery = Pick<ListQuery, "cursor" | "limit" | "select" | "sorts">;

/** A page of the rows `query` matches, as `page` asks for it. */
const pageOf = (scope: RecordScope, query: RowsQuery, page: PageQuery) =>
  run(scope, () => scope.handle.reader.list({ ...query, ...page, object: scope.binding }));

/**
 * How many rows `query` matches, capped at `RECORD_COUNT_CAP`, within its own budget
 * (`COUNT_TIMEOUT_MS`): a count that runs out of it is no total (null), not a failed page.
 */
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

/**
 * A page of the rows `query` matches (`pageOf`) and their total (`countOrNone`), read in
 * parallel.
 */
const pageAndCount = (scope: RecordScope, query: RowsQuery, page: PageQuery) =>
  Promise.all([pageOf(scope, query, page), countOrNone(scope, query)]);

type ListRecordsOptions = Omit<ListRecordsInput, "limit"> & { limit?: number };

/**
 * The condition of one column of a board (`records.list` `group`) on its select field: the
 * records holding that option, or, for `null`, those holding none of its options (empty, or an
 * option since removed). BAD_REQUEST for a field that isn't a select.
 */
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

/** Both filters, the second nested in the first's `and` (either may be none). */
const bothFilters = (first: SourceFilter | null, second: SourceFilter | null) =>
  first && second ? { conditions: [first, second], join: "and" as const } : (first ?? second);

/**
 * A page of records: a saved view's filter and sorts unless the input overrides them,
 * keyset-paged, with the labels of referenced records. The first page (no cursor) carries the
 * query's capped total (null when counting ran out of its time); the pages a cursor continues
 * don't count again (null). Date filters (column and overlay alike, and the count) mean calendar
 * days in `input.timeZone` (default UTC), relative ones counted from one moment of the call. A
 * `group` (one column of a board) narrows the filter to the records holding one option of a
 * select field, and is counted with it.
 */
export const listRecords = async (
  workspace: WorkspaceContext,
  input: ListRecordsOptions,
  load?: LoadObjectRows,
): Promise<RecordPage> => {
  const [scope, viewRow] = await Promise.all([
    openScope(workspace, input.object, load),
    input.viewId ? requireViewRow(workspace, input.viewId) : null,
  ]);
  const view = viewRow ? objectViewConfig(viewRow, scope.object.id, scope.attributes) : null;
  const requested = requestedAttributes(scope, input.attributeIds);
  const moment = { now: new Date(), timeZone: input.timeZone ?? DEFAULT_TIME_ZONE };
  const [viewFilter, groupFilter] = await Promise.all([
    sourceFilterOf(scope, input.filter ?? view?.filter ?? null, moment),
    input.group ? sourceFilterOf(scope, groupConditionOf(scope, input.group), moment) : null,
  ]);
  const filter = bothFilters(viewFilter, groupFilter);
  const searchText = (input.search ?? "").trim();
  const search = searchText ? { columns: searchColumnsOf(scope), text: searchText } : null;
  const query = { ...moment, filter, search };
  const pageQuery = {
    cursor: input.cursor ?? null,
    limit: input.limit ?? DEFAULT_LIMIT,
    select: selectColumns(scope, requested),
    sorts: sourceSortsOf(scope, input.sorts ?? view?.sorts ?? []),
  };
  // Only the first page is counted: the pages a cursor continues return a null total.
  const [page, total] =
    input.cursor === undefined
      ? await pageAndCount(scope, query, pageQuery)
      : [await pageOf(scope, query, pageQuery), null];
  const rows = await toRecordRows(scope, page.rows, requested);
  return {
    nextCursor: page.nextCursor,
    referenceLabels: await referenceLabelsOf(scope, rows, requested),
    rows,
    total,
  };
};

/** A row as stored, with its canonical record id. */
type StoredRow = SourceRow & { id: string };

/** Adds each matched row under the id that found it, unless that id has a row already. */
const addMatches = (rows: Map<string, StoredRow>, matches: readonly MatchedId[]) => {
  for (const { requested, row } of matches) {
    if (row.id && !rows.has(requested)) {
      rows.set(requested, { ...row, id: row.id });
    }
  }
  return rows;
};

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

/**
 * Records by id, in the order asked (missing ones are left out). Any id the database matches
 * finds its record, which comes back under its canonical id ("01" → "1").
 */
const fetchRecords = async (
  scope: RecordScope,
  recordIds: readonly string[],
  requested: readonly AttributeRow[] = scope.attributes.filter(isLive),
) => {
  const rows = await lookUpRows(scope, recordIds, selectColumns(scope, requested));
  const unique = new Map([...rows.values()].map((row) => [row.id, row]));
  const records = await toRecordRows(scope, [...unique.values()], requested);
  const byId = new Map(records.map((record) => [record.id, record]));
  return recordIds.flatMap((id) => {
    const record = byId.get(rows.get(id)?.id ?? "");
    return record ? [record] : [];
  });
};

/** A written record not read back: its id alone (`WrittenRecord`). */
const idOnly = (recordId: string): WrittenRecord => ({ id: recordId, readBack: false });

/** How long a write waits to read its records back before returning their ids only. */
export const READ_BACK_DEADLINE_MS = 5000;

/**
 * The records a write returns, in order: as stored, or — for a caller without `records:read` —
 * only their canonical ids (nothing is read), so a write-only key can't read records through
 * writes. The write committed before this runs, so it never fails or holds up the write: a
 * record it can't read back (deleted meanwhile, the read failed, or it took longer than
 * `READ_BACK_DEADLINE_MS`, as when our database stopped answering) comes back as its id alone.
 * Each says which it is (`WrittenRecord.readBack`).
 */
const writtenRecords = async (
  scope: RecordScope,
  recordIds: readonly string[],
): Promise<WrittenRecord[]> => {
  if (!hasScope(scope.workspace, "records:read")) {
    return recordIds.map(idOnly);
  }
  try {
    const records = await within(
      fetchRecords(scope, recordIds),
      READ_BACK_DEADLINE_MS,
      "Reading the written records back",
    );
    const byId = new Map(records.map((record) => [record.id, record]));
    return recordIds.map((recordId) => {
      const record = byId.get(recordId);
      return record ? { ...record, readBack: true } : idOnly(recordId);
    });
  } catch (error) {
    console.warn(
      `[records] ${objectLogName(scope.object)}: couldn't read written records back`,
      error,
    );
    return recordIds.map(idOnly);
  }
};

const writtenRecord = async (scope: RecordScope, recordId: string) => {
  const [record = idOnly(recordId)] = await writtenRecords(scope, [recordId]);
  return record;
};

/** One record: its values (only `attributeIds`' and the label, when given). */
export const getRecord = async (
  workspace: WorkspaceContext,
  input: { attributeIds?: readonly string[]; object: string; recordId: string },
  load?: LoadObjectRows,
) => {
  const scope = await openScope(workspace, input.object, load);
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

// ─── writing ────────────────────────────────────────────────────────────────

interface ValueWrites {
  columns: { target: ColumnAttributeRow; value: JsonValue }[];
  overlay: { target: AttributeRow; value: JsonValue }[];
}

/** A write's column values by column name, as the source writer takes them. */
const columnValues = (writes: ValueWrites) =>
  Object.fromEntries(writes.columns.map(({ target, value }) => [target.columnName, value]));

/**
 * Splits and validates written values (keyed by attribute id, slug or label; one attribute named
 * twice is BAD_REQUEST) into column and overlay writes, refusing an attribute a write of `mode`
 * can't set (`valueWriteRefusal`).
 */
const splitValues = (
  scope: RecordScope,
  values: Readonly<Record<string, JsonValue>>,
  mode: WriteMode,
): ValueWrites => {
  const writes: ValueWrites = { columns: [], overlay: [] };
  const named = resolveKeyedAttributes(scope.object.labelPlural, scope.attributes, values);
  for (const { attribute: target, value: raw } of named) {
    const refusal = valueWriteRefusal(target, mode);
    if (refusal !== null) {
      throw badValue(target, refusal);
    }
    const value = parseFieldValue(
      definitionOf(target),
      {
        config: target.config,
        id: target.id,
        isNullable: target.isNullable,
        label: target.label,
      },
      raw,
    );
    if (isColumnAttribute(target)) {
      writes.columns.push({ target, value });
    } else {
      writes.overlay.push({ target, value });
    }
  }
  return writes;
};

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
    let reason = "the database doesn't allow it";
    if (scope.source.accessMode === "read_only") {
      reason = "its data source is connected read-only";
    } else if (scope.object.relationKind === "foreign_table") {
      reason = "foreign tables are read-only";
    }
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

/** What every plan of a write shares: its actor, object (and its key) and the write's id. */
const planBase = (scope: RecordScope, write: WriteLogEntry): PlanBase => ({
  actor: scope.workspace.actor,
  key: [...keyOf(scope)],
  objectId: scope.object.id,
  organizationId: scope.workspace.organizationId,
  writeId: write.id,
});

/** What a write's failure answers (see `loggedWrite`). */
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

/**
 * Runs a record write as `write` (a new write id, its kind and object), logging its failure once
 * (`logWriteFailure`: a 5xx, with the write's id, kind, object and cause, no values). A failure
 * that isn't an `ORPCError` is rethrown as one wrapping it: our database unavailable (opening
 * the object, say) as SERVICE_UNAVAILABLE (`databaseUnavailable`: nothing is written before the
 * source COMMIT, and nothing after it rejects), anything else (a bug, a database error nothing
 * mapped) as INTERNAL_SERVER_ERROR, saying for the caller (a person, an API client, an agent)
 * the write id the log line names. Logged here, so the routes and the agent tools don't log it
 * again (with its message, which may quote a query and its values).
 */
const loggedWrite = async <T>(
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

/** Opens a write's object (`openScope`), naming it in the write's log line from then on. */
const openWrite = async (
  workspace: WorkspaceContext,
  write: WriteLogEntry,
  load?: LoadObjectRows,
) => {
  const scope = await openScope(workspace, write.object, load);
  write.object = objectLogName(scope.object);
  return scope;
};

/** `{ warning }` when there is one, else nothing (so results keep their shape). */
const withWarning = (warning: WriteWarning | null) => (warning ? { warning } : {});

/**
 * What a source write records right before its COMMIT (its `RecordIntent`, see `bookkeeping.ts`):
 * the intent of `plan`, which takes its place in the order of record writes; the plan at that
 * `seq` is the write's `recorded`, what it books once committed.
 */
const recordedIntent = async (
  plan: WritePlan,
  transaction: WriteContext,
): Promise<BookkeepingPlan> => ({ ...plan, seq: await recordIntent(plan, transaction) });

/**
 * A source write's failure as the caller sees it: a COMMIT whose outcome couldn't be learned as
 * OUTCOME_UNKNOWN, naming the records it touched (`recordIds`); the rest as `clientErrorOf` maps
 * them (an existing id a create named as CONFLICT).
 */
const sourceWriteError = (scope: RecordScope, cause: unknown, recordIds: readonly string[]) => {
  if (cause instanceof DataSourceError && cause.code === "outcome_unknown") {
    const source = scope.source.name;
    return new ORPCError("OUTCOME_UNKNOWN", {
      cause,
      data: { recordIds: [...recordIds] },
      message: `Couldn't confirm the change reached ${source}: the connection broke while it was saving. Check ${pluralNoun(recordIds.length, "record")} ${listSome(recordIds, 10)} before making the change again; if it was saved, its activity is recorded once ${source} answers.`,
    });
  }
  return clientErrorOf(scope, cause);
};

/** A source write (`work`), its failures mapped by `sourceWriteError`. */
const writeSource = async <T>(
  scope: RecordScope,
  recordIds: () => readonly string[],
  work: () => Promise<T>,
) => {
  try {
    return await work();
  } catch (error) {
    throw sourceWriteError(scope, error, recordIds());
  }
};

/**
 * Books a write whose source change committed (see `bookkeeping.ts`), within
 * `BOOKKEEPING_BUDGET_MS` from now. From the COMMIT on, the write stands, so this never rejects:
 * bookkeeping that doesn't land in time becomes the write's `RECORDING_DELAYED` warning (its
 * intent stays, and the recovery sweep after the workspace's next request, once the intent's
 * minute-long lease ran out, books and announces it), cells a delete at the same time dropped its
 * `VALUES_NOT_KEPT` warning. The booking announces the write.
 */
const bookCommitted = async (
  scope: RecordScope,
  plan: BookkeepingPlan,
): Promise<WriteWarning | null> => {
  const outcome = await runBookkeeping(plan, {
    budgetMs: BOOKKEEPING_BUDGET_MS,
    label: objectLogName(scope.object),
  });
  const source = scope.source.name;
  const recordIds = plan.records.map((record) => record.recordId);
  if (!outcome.ok) {
    if (plan.kind === "deleted") {
      return {
        attributeIds: [],
        code: "RECORDING_DELAYED",
        message: `Deleted from ${source}. The deletion appears in its activity once this workspace is next used, a minute from now at the earliest.`,
        recordIds,
      };
    }
    const attributeIds = planValueAttributeIds(plan);
    return {
      attributeIds,
      code: "RECORDING_DELAYED",
      message:
        attributeIds.length > 0
          ? `Saved to ${source}. Its activity and field values are still being recorded: they appear once this workspace is next used, a minute from now at the earliest. The record returned here doesn't show them yet.`
          : `Saved to ${source}. Its activity is still being recorded: it appears once this workspace is next used, a minute from now at the earliest.`,
      recordIds,
    };
  }
  announceBooked(outcome.events, scope.dto);
  if (outcome.dropped.length === 0) {
    return null;
  }
  return {
    attributeIds: [...new Set(outcome.dropped.map((cell) => cell.attributeId))],
    code: "VALUES_NOT_KEPT",
    message: `Saved to ${source}, but some field values weren't kept: the record was deleted at the same time.`,
    recordIds: [...new Set(outcome.dropped.map((cell) => cell.recordId))],
  };
};

/** The `seq` a write without a source part took at its proof (null until it did). */
interface ProofSeq {
  seq: WriteSeq | null;
}

/** A write without a source part, proved: when it was accepted, and the `seq` it took. */
interface Proof {
  acceptedAt: number;
  seq: WriteSeq;
}

/**
 * Proves records of a write without a source part (see `bookkeeping.ts`): one `READ ONLY`
 * transaction on the source looks them up (`proveRecords`, every id the database matches,
 * "01" finding "1") and, when it found any, takes the write's `seq` before it ends. Returns the
 * rows by the id as given, and the proof (null when no record was found).
 */
const proveRecords = async (scope: RecordScope, recordIds: readonly string[]) => {
  const acceptedAt = Date.now();
  keyOf(scope);
  const taken: ProofSeq = { seq: null };
  const matched = await run(scope, () =>
    scope.handle.writer.proveRecords(scope.binding, [...recordIds], async () => {
      taken.seq = await takeSeq();
    }),
  );
  const proof: Proof | null = taken.seq ? { acceptedAt, seq: taken.seq } : null;
  return { proof, rows: addMatches(new Map(), matched) };
};

/**
 * Books a proved write without a source part (`plan`, at its proof's `seq`) within what is left of
 * `BOOKKEEPING_BUDGET_MS` since it was accepted. When that fails nothing was saved (`notSaved`),
 * unless its outcome couldn't be learned (`unknownMessage` says what to check; by default, that
 * saving again is safe).
 */
const bookProved = async (
  scope: RecordScope,
  plan: WritePlan,
  proof: Proof,
  unknownMessage?: string,
) => {
  const outcome = await runBookkeeping(
    { ...plan, seq: proof.seq },
    {
      budgetMs: BOOKKEEPING_BUDGET_MS - (Date.now() - proof.acceptedAt),
      label: objectLogName(scope.object),
    },
  );
  if (!outcome.ok) {
    throw notSaved(outcome.cause, outcome.failure, unknownMessage);
  }
  return outcome;
};

/**
 * Creates records of one object (1–`MAX_CREATE_RECORDS`), all or none. Once every value is
 * validated, the source rows are inserted in one transaction (an explicit id that names an
 * existing record, or that two of them name, is CONFLICT, nothing inserted), and the write
 * records its intent, which takes its `seq`, right before its COMMIT (a write our database can't
 * record rolls back: nothing is written anywhere). Their overlay values and `created` events are
 * then booked (see `bookkeeping.ts`); a create whose INSERTs provably made new rows also clears
 * what earlier records of their ids left behind. From the COMMIT on the call never fails:
 * bookkeeping that doesn't land in time, or cells a delete at the same time removed, come back as
 * `warning`, since a retry would create the records twice. A COMMIT whose outcome couldn't be
 * learned is OUTCOME_UNKNOWN with the new records' ids. The records are returned in order (only
 * their ids without `records:read`, or when they can't be read back in time: see
 * `writtenRecords`).
 */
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
    const writes = input.records.map((record) => splitValues(scope, record.values, "create"));
    assertCellCount(writes.reduce((count, written) => count + written.overlay.length, 0));
    const base = planBase(scope, write);
    /** The plan of what the INSERTs wrote (their RETURNING names every new record's id). */
    const planOf = (rows: readonly InsertedRow[]) =>
      createdPlan(
        base,
        rows.map(({ row }, index) => {
          const written = writes[index];
          if (row.id === null || !written) {
            // Unreachable: the writer rolls back an insert into a keyed object that returns no
            // id, and returns one row per row given.
            throw new Error("An inserted record has no id.");
          }
          return {
            cells: overlayWritesOf(scope, row.id, written),
            columns: written.columns.map(({ target }) => ({
              after: row.values[target.columnName] ?? null,
              attributeId: target.id,
            })),
            recordId: row.id,
          };
        }),
        rows.every((row) => row.fresh),
      );
    // The new records' ids once their intent names them: what an unknown COMMIT is about.
    let plannedIds: readonly string[] = [];
    const { recorded } = await writeSource(
      scope,
      () => plannedIds,
      async () => {
        try {
          return await scope.handle.writer.insert(
            scope.binding,
            writes.map(columnValues),
            async (rows, transaction) => {
              const plan = planOf(rows);
              plannedIds = plan.records.map((record) => record.recordId);
              return await recordedIntent(plan, transaction);
            },
          );
        } catch (error) {
          if (error instanceof DataSourceError && error.conflict) {
            const { id, repeated } = error.conflict;
            throw new ORPCError("CONFLICT", {
              cause: error,
              message: repeated
                ? `Two of the ${scope.object.labelPlural.toLowerCase()} name id ${id}.`
                : `A ${scope.object.labelSingular.toLowerCase()} with id ${id} already exists.`,
            });
          }
          throw error;
        }
      },
    );
    const warning = await bookCommitted(scope, recorded);
    return {
      records: await writtenRecords(
        scope,
        recorded.records.map((record) => record.recordId),
      ),
      ...withWarning(warning),
    };
  });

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
  columns: update.writes.columns.map(({ target }) => ({
    attributeId: target.id,
    column: target.columnName,
  })),
  recordId: update.recordId,
});

/** The updates under their records' canonical ids, in order; NOT_FOUND for one with no record. */
const canonicalUpdates = (
  scope: RecordScope,
  planned: readonly { recordId: string; writes: ValueWrites }[],
  rows: ReadonlyMap<string, StoredRow>,
): CanonicalUpdate[] =>
  planned.map((update) => {
    const row = rows.get(update.recordId);
    if (!row) {
      throw missingRecord(scope, update.recordId);
    }
    return { recordId: row.id, writes: update.writes };
  });

/**
 * Updates that only write overlay values (no source part): their records are proved, and the
 * write's `seq` taken, in one source transaction (`proveRecords`), then booked within the budget
 * from acceptance. NOT_FOUND, with nothing written, for a record the source doesn't have, or one
 * a delete ended after the prove (as its source part would have failed). When the bookkeeping
 * fails, nothing was saved (GATEWAY_TIMEOUT or SERVICE_UNAVAILABLE), unless its outcome couldn't
 * be learned (SERVICE_UNAVAILABLE: saving again is safe).
 */
const updateOverlayOnly = async (
  scope: RecordScope,
  write: WriteLogEntry,
  planned: readonly { recordId: string; writes: ValueWrites }[],
) => {
  const proved = await proveRecords(
    scope,
    planned.map((update) => update.recordId),
  );
  const canonical = canonicalUpdates(scope, planned, proved.rows);
  const recordIds = canonical.map((update) => update.recordId);
  if (!proved.proof) {
    return recordIds;
  }
  const outcome = await bookProved(
    scope,
    updatedPlan(
      planBase(scope, write),
      canonical.map((update) => toPlannedUpdate(scope, update)),
      null,
    ),
    proved.proof,
  );
  const [gone] = outcome.ended;
  if (gone !== undefined) {
    throw missingRecord(scope, gone);
  }
  announceBooked(outcome.events, scope.dto);
  return recordIds;
};

/**
 * Validates and applies updates of one object; returns the canonical id of each updated record,
 * in order, and the warning about its bookkeeping, if any. Every value is checked and every
 * record looked up before anything is written, so a bad value or NOT_FOUND changes nothing.
 *
 * With any column value, the source's `updateMany` updates every record in one transaction (each
 * update must match one row, an overlay-only one included, so all apply or none), reading the
 * rows before under a row lock, so each change's before is the value it replaced; the write
 * records its intent, which takes its `seq`, in that transaction (see `createRecords`). The overlay
 * values and one `updated` event per record are booked after the COMMIT, which announces
 * `record.updated` for each record that changed. An update of overlay values only has no source
 * part (`updateOverlayOnly`).
 */
const updateAll = async (
  scope: RecordScope,
  write: WriteLogEntry,
  updates: readonly { recordId: string; values: Readonly<Record<string, JsonValue>> }[],
) => {
  const planned = updates.map((update) => {
    checkRecordId(scope, update.recordId);
    return { recordId: update.recordId, writes: splitValues(scope, update.values, "update") };
  });
  assertCellCount(planned.reduce((count, update) => count + update.writes.overlay.length, 0));
  if (!planned.some((update) => update.writes.columns.length > 0)) {
    return { recordIds: await updateOverlayOnly(scope, write, planned), warning: null };
  }
  assertCan(scope, scope.dto.canUpdate, "edited");
  const canonical = canonicalUpdates(
    scope,
    planned,
    await lookUpRows(
      scope,
      planned.map((update) => update.recordId),
      [],
    ),
  );
  const recordIds = canonical.map((update) => update.recordId);
  const base = planBase(scope, write);
  const { recorded } = await writeSource(
    scope,
    () => [...new Set(recordIds)],
    () =>
      scope.handle.writer.updateMany(
        scope.binding,
        canonical.map((update) => ({
          recordId: update.recordId,
          values: columnValues(update.writes),
        })),
        async (written: UpdatedRows, transaction) => {
          const plan = updatedPlan(
            base,
            canonical.map((update) => toPlannedUpdate(scope, update)),
            written,
          );
          // A write that changed nothing to book records no intent.
          return isEmptyPlan(plan) ? null : await recordedIntent(plan, transaction);
        },
      ),
  );
  const warning = recorded ? await bookCommitted(scope, recorded) : null;
  return { recordIds, warning };
};

/**
 * Updates one record (by any id that matches it); returns it under its canonical id (only the id
 * without `records:read` or when it can't be read back in time, see `writtenRecords`), with
 * `warning` about its bookkeeping, if any (see `updateAll`).
 */
export const updateRecord = (
  workspace: WorkspaceContext,
  input: { object: string; recordId: string; values: Readonly<Record<string, JsonValue>> },
  load?: LoadObjectRows,
) =>
  loggedWrite("update", input.object, async (write) => {
    const scope = await openWrite(workspace, write, load);
    const {
      recordIds: [recordId = input.recordId],
      warning,
    } = await updateAll(scope, write, [input]);
    return { record: await writtenRecord(scope, recordId), ...withWarning(warning) };
  });

/**
 * Several updates of one object (grid paste, bulk edit). Every value is validated and every
 * record looked up first; the source's rows then change in one transaction, so a constraint
 * failure on any row (deferred ones included) changes none, and the bookkeeping follows the
 * COMMIT (see `updateAll`). Returns the records in the order of the updates (only their ids
 * without `records:read` or when they can't be read back in time, see `writtenRecords`), with
 * `warning` about the bookkeeping, if any.
 */
export const updateRecords = (
  workspace: WorkspaceContext,
  input: {
    object: string;
    updates: readonly { recordId: string; values: Readonly<Record<string, JsonValue>> }[];
  },
) =>
  loggedWrite("update", input.object, async (write) => {
    const scope = await openWrite(workspace, write);
    const { recordIds, warning } = await updateAll(scope, write, input.updates);
    return { records: await writtenRecords(scope, recordIds), ...withWarning(warning) };
  });

/**
 * Deletes records by id. The ids are checked against the source first; the source's delete
 * holds the object's key exclusively, returns the rows it removed and records the write's intent
 * (its `seq`) right before its COMMIT. Every write the source applied to those rows before, and
 * every write without a source part that proved them before, has a lower `seq`, so the delete's
 * bookkeeping (one clearing `deleted` event per record, removing their overlay values) wins over
 * it however late that write books: no value of the deleted record comes back, nothing it wrote
 * is listed after "deleted", and a record that reuses the id inherits nothing. A delete that
 * removed nothing books nothing. From the COMMIT on it never fails (see `createRecords`); a COMMIT
 * whose outcome couldn't be learned is OUTCOME_UNKNOWN with the ids it was asked to remove.
 */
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
      return { deleted: 0 };
    }
    const base = planBase(scope, write);
    const { recorded, written: removed } = await writeSource(
      scope,
      () => recordIds,
      () =>
        scope.handle.writer.delete(
          scope.binding,
          recordIds,
          async (rows: DeletedRows, transaction) =>
            // A delete that removed nothing records no intent.
            rows.count > 0
              ? await recordedIntent(deletedPlan(base, rows.recordIds), transaction)
              : null,
        ),
    );
    if (removed.count === 0 || !recorded) {
      return { deleted: 0 };
    }
    const warning = await bookCommitted(scope, recorded);
    return { deleted: removed.count, ...withWarning(warning) };
  });

/**
 * The provenance a cell write of a value stores: as given (attributed to the writer when it names
 * no actor), none for `null`, and the writer when omitted (the old evidence described the old
 * value). A status-only write stores none: provenance describes a value.
 */
const cellProvenance = (
  cell: Extract<CellWrite, { value: JsonValue }>,
  workspace: WorkspaceContext,
) => {
  if (cell.provenance === null) {
    return null;
  }
  if (cell.provenance === undefined) {
    return { actor: workspace.actor };
  }
  return toStorableProvenance({
    ...cell.provenance,
    actor: cell.provenance.actor ?? workspace.actor,
  });
};

/**
 * The attribute a cell write names; otherwise BAD_REQUEST with the reference in `data`
 * (`attributeErrorData`), so a writer that read it before it was deleted tells that from a failure.
 */
const cellAttribute = (scope: RecordScope, ref: string) => {
  const found = findAttribute(scope.attributes, ref);
  if (!found) {
    const { attributes, object } = scope;
    throw badValue({ id: ref, label: ref }, noSuchAttribute(object.labelPlural, attributes, ref));
  }
  return found;
};

/** A caller's cell write, validated (see `cellWriteSchema`) and resolved to what is stored. */
const toOverlayWrite = (
  scope: RecordScope,
  cell: CellWrite,
  workspace: WorkspaceContext,
): OverlayWrite => {
  const target = cellAttribute(scope, cell.attributeId);
  if (target.storage !== "overlay") {
    throw badRequest(`${target.label} is stored in the table: update the record instead.`);
  }
  if (!cellWriteSchema.safeParse(cell).success) {
    throw badRequest(
      cell.value === undefined && cell.provenance !== undefined
        ? `A write of ${target.label} that leaves its value out can't name a provenance: provenance describes a value.`
        : `A write of ${target.label} isn't a valid cell write.`,
    );
  }
  checkRecordId(scope, cell.recordId);
  // Errors and provenance carry model or web text: cleaned to what we can store, not refused.
  const error = cell.error === undefined || cell.error === null ? null : toStorableText(cell.error);
  if (cell.value === undefined) {
    return { attributeId: target.id, error, recordId: cell.recordId, status: cell.status };
  }
  return {
    attributeId: target.id,
    error,
    provenance: cellProvenance(cell, workspace),
    recordId: cell.recordId,
    status: cell.status,
    value: parseFieldValue(
      definitionOf(target),
      { config: target.config, id: target.id, isNullable: true, label: target.label },
      cell.value,
    ),
  };
};

/**
 * A run's releases (see `setRecordCells`) under their records' canonical ids, which marks were
 * stored under: looked up on the source when it answers ("01" finds "1"), as given when it
 * can't (a run releases its cells when the source failed it too).
 */
const releasesUnderCanonicalIds = async (scope: RecordScope, writes: readonly OverlayWrite[]) => {
  try {
    const rows = await lookUpRows(
      scope,
      writes.map((write) => write.recordId),
      [],
    );
    return writes.map((write) => ({
      ...write,
      recordId: rows.get(write.recordId)?.id ?? write.recordId,
    }));
  } catch (error) {
    if (error instanceof ORPCError && error.cause instanceof DataSourceError) {
      return writes;
    }
    throw error;
  }
};

/**
 * Writes overlay cells (status, value, provenance) — how AI and plugin attributes report work.
 * A write of a value carries its provenance (the caller's actor, unless given; `null` for none);
 * a status-only write carries none (BAD_REQUEST when it names one). Values are validated like any
 * write; error and provenance text is cleaned to what jsonb can store (NUL dropped, lone
 * surrogates replaced by U+FFFD) rather than refused. A cell reaching `done` with a new value or
 * status adds an `enriched` event to its record's timeline. The records are proved, and the
 * write's `seq` taken, in one source transaction (`proveRecords`): cells are stored under each
 * record's canonical id, and cells of records that don't exist, or that a delete ended after the
 * prove, are dropped. A cell naming no attribute of the object, or a value its field doesn't take,
 * is BAD_REQUEST with the attribute in `data` (`attributeErrorData`), nothing written. Each part
 * of a cell (value, status) lands over those of writes ordered before it, whatever order they
 * book in. When the bookkeeping fails nothing was saved and it
 * fails (GATEWAY_TIMEOUT or SERVICE_UNAVAILABLE), as it does when the source can't be reached.
 * No `record.updated` is announced, so enrichment can't trigger itself. A write of more than
 * `MAX_CELLS_PER_WRITE` cells is refused (BAD_REQUEST) before anything is written. Answers how many
 * cells hold this write once booked, each once however many of its writes named it: not those
 * dropped, those whose field or object went after the prove, or those writes ordered after it
 * already replaced.
 *
 * With `onlyIfStatus` (status-only writes; BAD_REQUEST otherwise), each cell is written only if
 * its stored status is one of those at that moment, atomically (`updateCellStatusIf`: retried
 * within the budget, under the records' keys), under each record's canonical id when the source
 * answers and the id as given when it doesn't (`releasesUnderCanonicalIds`: a run releases the
 * cells it marked even when the source is down): a cell another run finished meanwhile keeps its
 * result, and a cell with no stored value is not created. Its status `seq` is left as it is (a
 * release completes the mark it releases). No events.
 */
export const setRecordCells = (
  workspace: WorkspaceContext,
  input: { cells: readonly CellWrite[]; object: string; onlyIfStatus?: readonly CellStatus[] },
  load?: LoadObjectRows,
) =>
  loggedWrite("set cells", input.object, async (write): Promise<{ written: number }> => {
    const { onlyIfStatus } = input;
    if (onlyIfStatus && input.cells.some((cell) => cell.value !== undefined)) {
      throw badRequest(
        "onlyIfStatus only changes a cell's status: leave out every cell's value, or drop onlyIfStatus.",
      );
    }
    const scope = await openWrite(workspace, write, load);
    const requested = input.cells.map((cell) => toOverlayWrite(scope, cell, workspace));
    if (requested.length === 0) {
      return { written: 0 };
    }
    assertCellCount(requested.length);
    if (onlyIfStatus) {
      const written = await updateCellStatusIf(
        workspace.organizationId,
        scope.object.id,
        mergeCellWrites(await releasesUnderCanonicalIds(scope, requested)),
        onlyIfStatus,
      );
      return { written };
    }
    const proved = await proveRecords(
      scope,
      requested.map((cell) => cell.recordId),
    );
    const writes = requested.flatMap((cell) => {
      const row = proved.rows.get(cell.recordId);
      return row ? [{ ...cell, recordId: row.id }] : [];
    });
    if (!proved.proof || writes.length === 0) {
      return { written: 0 };
    }
    const { written } = await bookProved(
      scope,
      enrichedPlan(planBase(scope, write), writes),
      proved.proof,
    );
    return { written };
  });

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
 * Label search through the source reader: a case-insensitive match on the label column's text (so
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

/** Records whose label matches `query` (case-insensitive), for pickers and mentions. */
export const searchRecords = async (
  workspace: WorkspaceContext,
  input: { limit: number; object: string; query: string },
): Promise<{ results: RecordSearchResult[] }> => {
  const scope = await openScope(workspace, input.object);
  keyOf(scope);
  const { label } = scope;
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
        !reference.columnName ||
        mapping?.columns.length !== 1 ||
        !isKeyOf(scope, mapping.targetColumns) ||
        !mapping.targetColumns.every((column) => liveColumns.has(column))
      ) {
        return null;
      }
      const owner = await openOwner(reference.objectId);
      const owning = owner.byId.get(reference.id);
      if (!owning || !isColumnAttribute(owning)) {
        return null;
      }
      const requested = owner.attributes.filter(isLive);
      const [page, total] = await pageAndCount(
        owner,
        {
          filter: {
            conditions: [
              { column: owning.columnName, kind: "column", operator: "eq", value: record.id },
            ],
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
        rows: await toRecordRows(owner, page.rows, requested),
        // A count that ran out of time: at least the rows shown.
        total: total?.count ?? page.rows.length,
      };
    }),
  );
  return { related: related.filter((group) => group !== null) };
};

/**
 * A record's timeline, newest first: from our database alone, so only the object's row is read
 * (`requireObjectRow`), not its source.
 */
export const listRecordEvents = async (
  workspace: WorkspaceContext,
  input: { limit: number; object: string; recordId: string },
) => {
  const object = await requireObjectRow(db, workspace.organizationId, input.object);
  const rows = await db
    .select()
    .from(recordEvent)
    .where(
      and(
        eq(recordEvent.organizationId, workspace.organizationId),
        eq(recordEvent.objectId, object.id),
        eq(recordEvent.recordId, input.recordId),
      ),
    )
    .orderBy(desc(recordEvent.seq))
    .limit(input.limit);
  return { events: rows.map(toRecordEvent) };
};

/**
 * Adds a comment to a record's timeline, ordered like a write without a source part: the record
 * is proved, and the comment's `seq` taken, in one source transaction (`proveRecords`; NOT_FOUND
 * when the record doesn't exist), so it is listed before any "deleted" that came after it, and
 * dated when its `seq` was taken. It is booked as a plan of its own (one `comment` event), retried
 * within the budget; when that fails nothing was saved, unless its outcome couldn't be learned
 * (SERVICE_UNAVAILABLE: check the timeline before posting it again).
 */
export const commentOnRecord = (
  workspace: WorkspaceContext,
  input: { message: string; object: string; recordId: string },
) =>
  loggedWrite("comment", input.object, async (write) => {
    const scope = await openWrite(workspace, write);
    checkRecordId(scope, input.recordId);
    const proved = await proveRecords(scope, [input.recordId]);
    const row = proved.rows.get(input.recordId);
    if (!row || !proved.proof) {
      throw missingRecord(scope, input.recordId);
    }
    const {
      events: [event],
    } = await bookProved(
      scope,
      commentPlan(planBase(scope, write), row.id, input.message),
      proved.proof,
      "Couldn't confirm the comment was saved: check the timeline before posting it again.",
    );
    if (!event) {
      throw missingRecord(scope, input.recordId);
    }
    return { event: toRecordEvent(event) };
  });
