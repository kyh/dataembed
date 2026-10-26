/**
 * The overlay: values dataembed stores for a record outside its source table (AI and plugin
 * attributes, attributes added to connected databases), one `record_value` row per
 * `(attribute, record)`.
 *
 * Filtering on an overlay attribute runs in our database first and is pushed down to the source
 * as a record-id set. The condition is compiled by the same SQL compiler the adapters use, over a
 * subquery that exposes each overlay value as a typed `"value"` column, so overlay and column
 * filters share one set of semantics. Records without a row count as empty: negative operators
 * (`ne`, `notILike`, `notInArray`, `isEmpty`) are evaluated as "not in the matches of the
 * positive operator", which includes them; likewise a checkbox "is false" is "not checked".
 */
import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { FilterCondition, FilterOperator } from "@repo/contract/crm/filter-schema";
import type { CellMeta, JsonValue, Provenance } from "@repo/contract/crm/value-schema";
import { and, eq, inArray, lt, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { recordValue } from "@repo/db/drizzle-schema";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { z } from "zod";

import type { AdapterCondition, ColumnBinding, ColumnKind } from "../datasource/adapter";
import {
  compileFilter,
  createFilterContext,
  MAX_RECORD_IDS,
} from "../datasource/postgres/compile-filter";
import { createParamList } from "../datasource/postgres/sql";
import type { DbExecutor } from "./db-executor";
import { badRequest, toClientError } from "./errors";

export type RecordValueRow = typeof recordValue.$inferSelect;

const OVERLAY_COLUMN = "value";

/** The positive operator a negative one is evaluated through (then negated). */
const POSITIVE_OF: Partial<Record<FilterOperator, FilterOperator>> = {
  isEmpty: "isNotEmpty",
  ne: "eq",
  notILike: "iLike",
  notInArray: "inArray",
};

const NUMERIC_TEXT = String.raw`^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*$`;
const DATE_TEXT = String.raw`^\d{4}-\d{2}-\d{2}$`;
const TIMESTAMP_TEXT = String.raw`^\d{4}-\d{2}-\d{2}([Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?([Zz]|[+-]\d{2}(:?\d{2})?)?$`;
const TEXT = "rv.value #>> '{}'";
const TYPE = "jsonb_typeof(rv.value)";

interface OverlayColumn {
  binding: Omit<ColumnBinding, "column">;
  /** SQL turning `rv.value` (jsonb) into a typed value; NULL when it doesn't fit the type. */
  expression: string;
}

const column = (kind: ColumnKind, cast: string, expression: string, isArray = false) => ({
  binding: { cast, isArray, kind },
  expression,
});

const OVERLAY_COLUMNS = {
  boolean: column("boolean", "bool", `CASE WHEN ${TYPE} = 'boolean' THEN (${TEXT})::boolean END`),
  date: column(
    "date",
    "date",
    `CASE WHEN ${TYPE} = 'string' AND (${TEXT}) ~ '${DATE_TEXT}' THEN (${TEXT})::date END`,
  ),
  json: column("json", "jsonb", "rv.value"),
  number: column(
    "number",
    "numeric",
    `CASE WHEN ${TYPE} = 'number' THEN (${TEXT})::numeric WHEN ${TYPE} = 'string' AND (${TEXT}) ~ '${NUMERIC_TEXT}' THEN (${TEXT})::numeric END`,
  ),
  text: column(
    "text",
    "text",
    `CASE WHEN ${TYPE} IN ('string', 'number', 'boolean') THEN ${TEXT} END`,
  ),
  textArray: column(
    "text",
    "text",
    `CASE WHEN ${TYPE} = 'array' THEN ARRAY(SELECT jsonb_array_elements_text(rv.value)) END`,
    true,
  ),
  timestamp: column(
    "timestamp",
    "timestamptz",
    `CASE WHEN ${TYPE} = 'string' AND (${TEXT}) ~ '${TIMESTAMP_TEXT}' THEN (${TEXT})::timestamptz END`,
  ),
} satisfies Record<string, OverlayColumn>;

/** How an overlay attribute's values are typed for filtering. */
const overlayColumnOf = (type: string, variant: FilterVariant): OverlayColumn => {
  switch (variant) {
    case "boolean": {
      return OVERLAY_COLUMNS.boolean;
    }
    case "date": {
      return type === "date" ? OVERLAY_COLUMNS.date : OVERLAY_COLUMNS.timestamp;
    }
    case "multiSelect": {
      return OVERLAY_COLUMNS.textArray;
    }
    case "none": {
      return OVERLAY_COLUMNS.json;
    }
    case "number": {
      return OVERLAY_COLUMNS.number;
    }
    case "select":
    case "text": {
      return OVERLAY_COLUMNS.text;
    }
    default: {
      const unknownVariant: never = variant;
      return unknownVariant;
    }
  }
};

const matchRowsSchema = z.array(z.object({ record_id: z.string() }));

export interface OverlayFilterTarget {
  attributeId: string;
  filterVariant: FilterVariant;
  label: string;
  organizationId: string;
  type: string;
}

/**
 * Evaluates one overlay condition and returns it as a record-id condition for the adapter, or
 * null when the condition has no value (ignored, as the grid does). BAD_REQUEST when more than
 * `MAX_RECORD_IDS` records match.
 */
/**
 * The condition to evaluate in our database and whether to negate its matches. Negative
 * operators go through their positive form; a checkbox condition through "is checked", since an
 * empty checkbox (no row, or a non-true value) reads as unchecked, as it does for columns.
 */
interface EvaluatedCondition {
  condition: FilterCondition;
  /** Match the records outside the condition's matches (rows without a value included). */
  negate: boolean;
}

const evaluatedForm = (variant: FilterVariant, condition: FilterCondition): EvaluatedCondition => {
  const [text] = Array.isArray(condition.value) ? condition.value : [condition.value];
  if (
    variant === "boolean" &&
    (condition.operator === "eq" || condition.operator === "ne") &&
    (text === "true" || text === "false")
  ) {
    const checked = (condition.operator === "eq") === (text === "true");
    return { condition: { ...condition, operator: "eq", value: "true" }, negate: !checked };
  }
  const positive = POSITIVE_OF[condition.operator];
  return positive
    ? { condition: { ...condition, operator: positive }, negate: true }
    : { condition, negate: false };
};

export const overlayCondition = async (
  target: OverlayFilterTarget,
  condition: FilterCondition,
  timeZone: string,
): Promise<AdapterCondition | null> => {
  const evaluated = evaluatedForm(target.filterVariant, condition);
  const overlay = overlayColumnOf(target.type, target.filterVariant);
  const params = createParamList();
  const organization = params.bind(target.organizationId, "text");
  const attribute = params.bind(target.attributeId, "uuid");
  const context = createFilterContext(
    {
      columns: [{ ...overlay.binding, column: OVERLAY_COLUMN }],
      primaryKey: null,
      schema: "",
      table: "",
    },
    params,
    timeZone,
  );
  let predicate: string | null = null;
  try {
    predicate = compileFilter(context, {
      conditions: [
        {
          column: OVERLAY_COLUMN,
          kind: "column",
          operator: evaluated.condition.operator,
          value: evaluated.condition.value,
        },
      ],
      join: "and",
    });
  } catch (error) {
    throw toClientError(error, () => target.label);
  }
  if (predicate === null) {
    return null;
  }
  const limit = params.bind(String(MAX_RECORD_IDS + 1), "int4");
  const text = `SELECT overlay.record_id FROM (
  SELECT rv.record_id, ${overlay.expression} AS "${OVERLAY_COLUMN}"
  FROM public.record_value rv
  WHERE rv.organization_id = ${organization} AND rv.attribute_id = ${attribute}
) AS overlay WHERE ${predicate} LIMIT ${limit}`;
  const rows = matchRowsSchema.parse(await db.$client.unsafe(text, params.values));
  if (rows.length > MAX_RECORD_IDS) {
    throw badRequest(
      `The filter on ${target.label} matches too many records (over ${MAX_RECORD_IDS.toLocaleString("en-US")}). Narrow it down.`,
    );
  }
  return {
    kind: "records",
    negate: evaluated.negate,
    recordIds: rows.map((row) => row.record_id),
  };
};

/** Overlay rows for these attributes and records, keyed `recordId → attributeId → row`. */
export const loadOverlayRows = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
  attributeIds: readonly string[],
  recordIds: readonly string[],
) => {
  const byRecord = new Map<string, Map<string, RecordValueRow>>();
  if (attributeIds.length === 0 || recordIds.length === 0) {
    return byRecord;
  }
  const rows = await executor
    .select()
    .from(recordValue)
    .where(
      and(
        eq(recordValue.organizationId, organizationId),
        eq(recordValue.objectId, objectId),
        inArray(recordValue.attributeId, [...attributeIds]),
        inArray(recordValue.recordId, [...recordIds]),
      ),
    );
  for (const row of rows) {
    const cells = byRecord.get(row.recordId) ?? new Map<string, RecordValueRow>();
    cells.set(row.attributeId, row);
    byRecord.set(row.recordId, cells);
  }
  return byRecord;
};

export const toCellMeta = (row: RecordValueRow): CellMeta => ({
  error: row.error,
  provenance: row.provenance,
  status: row.status,
  updatedAt: row.updatedAt.toISOString(),
});

export interface OverlayWrite {
  attributeId: string;
  error: string | null;
  /** Undefined keeps the stored provenance (e.g. marking a cell `running` or `failed`). */
  provenance: Provenance | null | undefined;
  recordId: string;
  status: RecordValueRow["status"];
  /** Undefined keeps the stored value (e.g. marking a cell `running`). */
  value: JsonValue | undefined;
}

/** Rows per upsert statement (each row binds a handful of parameters; Postgres allows 65,535). */
const UPSERT_CHUNK = 1000;

/** Where a write is ordered (see `bookkeeping.ts`): its `seq`, and its floor below it. */
export interface CellOrder {
  /** A `seq` taken before the write proved its records exist (its `seq`, with a source part). */
  floorSeq: number;
  seq: number;
}

/**
 * Upserts overlay cells for one object, as the write ordered at `order` (see `bookkeeping.ts`).
 * Undefined `value`/`provenance` keep what is stored. A cell with a value stores the write's
 * `seq` (`write_seq`) and floor (`floor_seq`) with it and replaces only a value a write with a
 * lower `seq` set (stored `write_seq` below it). A status-only cell (no value) sets status, error
 * and provenance only, never `value`, `write_seq` or `floor_seq` (a row it creates starts at 0),
 * and only where no write with a higher `seq` set the value. `beforeStatement` runs before each
 * statement (an attempt that was abandoned throws there, so nothing more is sent).
 */
export const writeOverlayRows = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
  writes: readonly OverlayWrite[],
  order: CellOrder,
  beforeStatement?: () => void,
) => {
  const row = (write: OverlayWrite) => ({
    attributeId: write.attributeId,
    error: write.error,
    floorSeq: write.value === undefined ? 0 : order.floorSeq,
    objectId,
    organizationId,
    provenance: write.provenance ?? null,
    recordId: write.recordId,
    status: write.status,
    updatedAt: sql`now()`,
    value: write.value ?? null,
    writeSeq: write.value === undefined ? 0 : order.seq,
  });
  const target = [recordValue.attributeId, recordValue.recordId];
  // One upsert per combination of kept fields: the conflict update can only name columns.
  const groups = new Map<string, OverlayWrite[]>();
  for (const write of writes) {
    const key = `${write.value === undefined}:${write.provenance === undefined}`;
    groups.set(key, [...(groups.get(key) ?? []), write]);
  }
  for (const group of groups.values()) {
    const [first] = group;
    if (!first) {
      continue;
    }
    const set: PgUpdateSetSource<typeof recordValue> = {
      error: sql`excluded.error`,
      status: sql`excluded.status`,
      updatedAt: sql`now()`,
    };
    if (first.provenance !== undefined) {
      set.provenance = sql`excluded.provenance`;
    }
    const statusOnly = first.value === undefined;
    if (!statusOnly) {
      set.value = sql`excluded.value`;
      set.writeSeq = sql`excluded.write_seq`;
      set.floorSeq = sql`excluded.floor_seq`;
    }
    const setWhere = statusOnly
      ? sql`${recordValue.writeSeq} <= ${order.seq}`
      : sql`${recordValue.writeSeq} < excluded.write_seq`;
    for (let start = 0; start < group.length; start += UPSERT_CHUNK) {
      beforeStatement?.();
      await executor
        .insert(recordValue)
        .values(group.slice(start, start + UPSERT_CHUNK).map(row))
        .onConflictDoUpdate({ set, setWhere, target });
    }
  }
};

/** Cells per conditional status update. */
const STATUS_UPDATE_CHUNK = 500;

/**
 * Updates the status and error (and provenance, when a write gives one) of stored cells whose
 * status is one of `statuses` right now. Condition and write are one statement per chunk, so a
 * cell another writer moved on meanwhile is left alone. Cells with no stored row are skipped,
 * never created; values are never written (callers pass status-only writes). `beforeStatement`
 * runs before each statement (see `writeOverlayRows`).
 */
export const updateOverlayStatusIf = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
  writes: readonly OverlayWrite[],
  statuses: readonly RecordValueRow["status"][],
  beforeStatement?: () => void,
) => {
  if (statuses.length === 0) {
    return;
  }
  const allowed = sql.join(
    statuses.map((status) => sql`${status}`),
    sql`, `,
  );
  for (let start = 0; start < writes.length; start += STATUS_UPDATE_CHUNK) {
    const cells = writes.slice(start, start + STATUS_UPDATE_CHUNK).map((write) => ({
      attribute_id: write.attributeId,
      error: write.error,
      keep_provenance: write.provenance === undefined,
      provenance: write.provenance ?? null,
      record_id: write.recordId,
      status: write.status,
    }));
    beforeStatement?.();
    await executor.execute(sql`UPDATE public.record_value AS rv
SET status = cell.status::cell_status,
  error = cell.error,
  provenance = CASE WHEN cell.keep_provenance THEN rv.provenance ELSE cell.provenance END,
  updated_at = now()
FROM jsonb_to_recordset(${JSON.stringify(cells)}::jsonb) AS cell(
  attribute_id uuid, record_id text, status text, error text, provenance jsonb, keep_provenance boolean
)
WHERE rv.organization_id = ${organizationId}
  AND rv.object_id = ${objectId}::uuid
  AND rv.attribute_id = cell.attribute_id
  AND rv.record_id = cell.record_id
  AND rv.status::text IN (${allowed})`);
  }
};

/**
 * Removes the cells these records' earlier life left behind (see `bookkeeping.ts`), as a write at
 * `seq` of `kind`:
 * - a delete removes every cell whose write began before it (`floor_seq` below its `seq`; never
 *   above `write_seq`, and 0 where a status-only write created the row), whenever that write
 *   booked: no value of a write the source applied before the delete, or that found the record
 *   before it, survives it;
 * - a create removes every cell a write booked below its `seq` (`write_seq`), so a reused id never
 *   inherits values of a record deleted before (when that delete's bookkeeping failed, or the
 *   source deleted it on its own).
 * Cells of writes that began after the delete stay: they belong to a record created after it.
 */
export const clearOverlayRowsBefore = async (
  executor: DbExecutor,
  organizationId: string,
  objectId: string,
  recordIds: readonly string[],
  { kind, seq }: { kind: "created" | "deleted"; seq: number },
) => {
  if (recordIds.length === 0) {
    return;
  }
  await executor
    .delete(recordValue)
    .where(
      and(
        eq(recordValue.organizationId, organizationId),
        eq(recordValue.objectId, objectId),
        inArray(recordValue.recordId, [...recordIds]),
        lt(kind === "deleted" ? recordValue.floorSeq : recordValue.writeSeq, seq),
      ),
    );
};
