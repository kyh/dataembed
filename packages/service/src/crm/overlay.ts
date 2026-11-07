/**
 * The overlay: values dataembed stores for a record outside its source table (AI and plugin
 * attributes, attributes added to connected databases), one `record_value` row per
 * `(attribute, record)`.
 *
 * Filtering on an overlay attribute runs in our database first and is pushed down to the source
 * as a record-id set. The condition is compiled by the same SQL compiler Postgres sources use,
 * over a subquery that exposes each overlay value as a typed `"value"` column, so overlay and column
 * filters share one set of semantics. Records without a row count as empty: negative operators
 * (`ne`, `notILike`, `notInArray`, `isEmpty`) are evaluated as "not in the matches of the
 * positive operator", which includes them; likewise a checkbox "is false" is "not checked".
 */
import type { FilterVariant } from "@repo/contract/crm/attribute-schema";
import type { FilterCondition, FilterOperator } from "@repo/contract/crm/filter-schema";
import type { CellMeta, JsonValue, Provenance } from "@repo/contract/crm/value-schema";
import {
  cellStatusSchema,
  jsonValueSchema,
  provenanceSchema,
} from "@repo/contract/crm/value-schema";
import { and, eq, gt, inArray, lt, sql } from "@repo/db";
import { db } from "@repo/db/drizzle-client";
import { recordValue } from "@repo/db/drizzle-schema";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { z } from "zod";

import type { ColumnBinding, ColumnKind, SourceCondition } from "../datasource/source";
import {
  compileFilter,
  createFilterContext,
  MAX_RECORD_IDS,
} from "../datasource/postgres/compile-filter";
import { createParamList } from "../datasource/postgres/sql";
import type { DbExecutor, DbTransaction } from "./db-executor";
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

/** An overlay column typed as a Postgres column of `sourceType` (our own database's types). */
const column = (kind: ColumnKind, sourceType: string, expression: string, isArray = false) => ({
  binding: { isArray, kind, sourceType },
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

interface OverlayFilterTarget {
  attributeId: string;
  filterVariant: FilterVariant;
  label: string;
  organizationId: string;
  type: string;
}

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

/**
 * Evaluates one overlay condition and returns it as a record-id condition for the source, or
 * null when the condition has no value (ignored, as the grid does). Relative dates count from the
 * query's `now`, in its `timeZone`. BAD_REQUEST when more than `MAX_RECORD_IDS` records match.
 */
export const overlayCondition = async (
  target: OverlayFilterTarget,
  condition: FilterCondition,
  query: { now: Date; timeZone: string },
): Promise<SourceCondition | null> => {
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
    query,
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
    throw toClientError(error, () => ({ id: target.attributeId, label: target.label }));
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
        inArray(recordValue.attributeId, attributeIds),
        inArray(recordValue.recordId, recordIds),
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

/** What every cell write sets: the status part (status and error). */
interface CellStatusPart {
  attributeId: string;
  error: string | null;
  recordId: string;
  status: RecordValueRow["status"];
}

/**
 * One cell write. A write of a value sets both parts of the cell: its value, with the provenance
 * describing it (`null`: none), and its status. A status-only write (marking a cell `queued`,
 * `running` or `failed`) sets the status part only and never carries provenance: provenance
 * describes a value.
 */
export type OverlayWrite =
  | (CellStatusPart & { provenance: Provenance | null; value: JsonValue })
  | (CellStatusPart & { provenance?: undefined; value?: undefined });

const cellStatusFields = {
  attributeId: z.string(),
  error: z.string().nullable(),
  recordId: z.string(),
  status: cellStatusSchema,
};

/** A cell write as a stored plan holds it (see `OverlayWrite`). */
export const overlayWriteSchema: z.ZodType<OverlayWrite> = z.union([
  z.object({
    ...cellStatusFields,
    provenance: provenanceSchema.nullable(),
    value: jsonValueSchema,
  }),
  z.object(cellStatusFields),
]);

/** Rows per upsert statement (each row binds a handful of parameters; Postgres allows 65,535). */
const UPSERT_CHUNK = 1000;

/** A part of the stored cell, taken over from the upsert's row only when its `seq` is higher. */
const fromLater = (part: "status" | "value", name: string) =>
  sql.raw(
    `CASE WHEN "record_value"."${part}_seq" < excluded."${part}_seq" THEN excluded."${name}" ELSE "record_value"."${name}" END`,
  );

/**
 * Upserts overlay cells for one object, as the write ordered at `seq` (see `bookkeeping.ts`).
 * Each part of a cell is written only over a part a lower `seq` set: the value part (value,
 * provenance, `value_seq`) by a write of a value, the status part (status, error, `status_seq`)
 * by every write. A row a status-only write creates has no value (`value_seq` 0). One upsert
 * shape for every write: the conflict update takes each column from the row with the higher
 * `seq` of its part. In a bookkeeping attempt: its `step` runs before each statement (an attempt
 * that was abandoned throws there, so nothing more is sent).
 */
export const writeOverlayRows = async (
  tx: DbTransaction,
  organizationId: string,
  objectId: string,
  writes: readonly OverlayWrite[],
  seq: number,
  step: () => void,
) => {
  const row = (write: OverlayWrite) => ({
    attributeId: write.attributeId,
    error: write.error,
    objectId,
    organizationId,
    provenance: write.value === undefined ? null : write.provenance,
    recordId: write.recordId,
    status: write.status,
    statusSeq: seq,
    value: write.value ?? null,
    valueSeq: write.value === undefined ? 0 : seq,
  });
  const set: PgUpdateSetSource<typeof recordValue> = {
    error: fromLater("status", "error"),
    provenance: fromLater("value", "provenance"),
    status: fromLater("status", "status"),
    statusSeq: sql`GREATEST(${recordValue.statusSeq}, excluded.status_seq)`,
    value: fromLater("value", "value"),
    valueSeq: sql`GREATEST(${recordValue.valueSeq}, excluded.value_seq)`,
  };
  for (let start = 0; start < writes.length; start += UPSERT_CHUNK) {
    step();
    await tx
      .insert(recordValue)
      .values(writes.slice(start, start + UPSERT_CHUNK).map(row))
      .onConflictDoUpdate({
        set,
        setWhere: sql`${recordValue.valueSeq} < excluded.value_seq OR ${recordValue.statusSeq} < excluded.status_seq`,
        target: [recordValue.attributeId, recordValue.recordId],
      });
  }
};

/** Cells per conditional status update. */
const STATUS_UPDATE_CHUNK = 500;

/**
 * Updates the status and error of stored cells whose status is one of `statuses` right now (a
 * run releasing the cells it still holds). Condition and write are one statement per chunk, so a
 * cell another writer moved on meanwhile is left alone. Cells with no stored row are skipped,
 * never created; values, provenance and `status_seq` are left as they are: a release completes
 * the mark it releases, so writes ordered after that mark still override it and writes ordered
 * before it don't. Answers how many cells it changed. In a bookkeeping attempt, like
 * `writeOverlayRows`.
 */
export const updateOverlayStatusIf = async (
  tx: DbTransaction,
  organizationId: string,
  objectId: string,
  writes: readonly OverlayWrite[],
  statuses: readonly RecordValueRow["status"][],
  step: () => void,
) => {
  const allowed = sql.join(
    statuses.map((status) => sql`${status}`),
    sql`, `,
  );
  let changed = 0;
  for (let start = 0; start < writes.length; start += STATUS_UPDATE_CHUNK) {
    const cells = writes.slice(start, start + STATUS_UPDATE_CHUNK).map((write) => ({
      attribute_id: write.attributeId,
      error: write.error,
      record_id: write.recordId,
      status: write.status,
    }));
    step();
    const { count } = await tx.execute(sql`UPDATE public.record_value AS rv
SET status = cell.status::cell_status,
  error = cell.error,
  updated_at = now()
FROM jsonb_to_recordset(${JSON.stringify(cells)}::jsonb) AS cell(
  attribute_id uuid, record_id text, status text, error text
)
WHERE rv.organization_id = ${organizationId}
  AND rv.object_id = ${objectId}::uuid
  AND rv.attribute_id = cell.attribute_id
  AND rv.record_id = cell.record_id
  AND rv.status::text IN (${allowed})`);
    changed += count;
  }
  return changed;
};

/**
 * Ends these records' earlier incarnation, as a write at `seq` that clears (a delete, or a create
 * that made a new row; see `bookkeeping-plan.ts`): removes every cell whose status part is below
 * `seq` (its value part is too: never above it), then the value part below `seq` of the cells a
 * later write marked. Cells of writes ordered after it stay: they belong to the record after it.
 * In a bookkeeping attempt, like `writeOverlayRows`.
 */
export const clearOverlayRowsBefore = async (
  tx: DbTransaction,
  organizationId: string,
  objectId: string,
  recordIds: readonly string[],
  seq: number,
  step: () => void,
) => {
  if (recordIds.length === 0) {
    return;
  }
  const ofRecords = and(
    eq(recordValue.organizationId, organizationId),
    eq(recordValue.objectId, objectId),
    inArray(recordValue.recordId, recordIds),
  );
  step();
  await tx.delete(recordValue).where(and(ofRecords, lt(recordValue.statusSeq, seq)));
  step();
  await tx
    .update(recordValue)
    .set({ provenance: null, value: null, valueSeq: 0 })
    .where(and(ofRecords, gt(recordValue.valueSeq, 0), lt(recordValue.valueSeq, seq)));
};
