/**
 * Statements for the Postgres reader and writer: list (keyset paged), count (capped or
 * estimated), get by ids, insert, update and delete. Identifiers come only from the
 * `ObjectBinding` (checked by `columnOf`) and are quoted by `quoteIdent`; every value is a
 * `$n::text::<cast>` parameter.
 *
 * Selected values use positional aliases (`v0…` values, `k0…` key texts, `s0…` sort texts) so
 * arbitrary column names never collide; `readRow` maps them back.
 */
import { MAX_SORTS } from "@repo/contract/crm/filter-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";

import { validationError } from "../errors";
import { encodeRecordId } from "../record-id";
import type { CountQuery, ListQuery, ObjectBinding, SourceRow } from "../source";
import { MATCHES_PER_VALUE } from "../source";
import type { Comparable, PgColumn } from "./binding";
import {
  columnOf,
  comparableOf,
  keyColumnsOf,
  keyComparableOf,
  selectTextOf,
  tableOf,
} from "./binding";
import {
  assertTimeZone,
  compileFilter,
  compileSearch,
  createFilterContext,
  keyPartsOf,
  recordMembership,
} from "./compile-filter";
import type { CursorPosition, SortTerm } from "./cursor";
import {
  cursorSignature,
  decodeCursor,
  encodeCursor,
  keysetPredicate,
  MAX_CURSOR_OFFSET,
} from "./cursor";
import { valueFromText, valueToParam } from "./normalize";
import type { ParamList, SqlQuery } from "./sql";
import { createParamList, quoteIdent, quoteLiteral } from "./sql";

/** Largest page `list` returns. */
const MAX_LIST_LIMIT = 200;
/** Largest cap `count` accepts. */
const MAX_COUNT_CAP = 1_000_000;

/** A result row as text: every selected expression is `::text` (or NULL). */
export type TextRow = Readonly<Record<string, string | null>>;

/** How to turn a result row back into an `SourceRow`. */
export interface RowPlan {
  keyAliases: string[];
  sortAliases: string[];
  values: { alias: string; column: PgColumn }[];
}

interface PlannedQuery extends SqlQuery {
  plan: RowPlan;
}

interface CompiledList extends PlannedQuery {
  /** Page size requested (the statement fetches one extra row to detect a next page). */
  limit: number;
  position: CursorPosition | null;
  signature: string;
}

const uniqueColumns = (object: ObjectBinding, names: readonly string[]) => {
  const seen = new Set<string>();
  const columns: PgColumn[] = [];
  for (const name of names) {
    if (!seen.has(name)) {
      seen.add(name);
      columns.push(columnOf(object, name));
    }
  }
  return columns;
};

/** Select list + plan for the requested columns (key columns always included). */
const selectPlan = (
  object: ObjectBinding,
  select: readonly string[],
  sorts: readonly SortTerm[] = [],
) => {
  const keyColumns = keyColumnsOf(object) ?? [];
  const columns = uniqueColumns(object, [...select, ...keyColumns.map((column) => column.column)]);
  const values = columns.map((column, index) => ({ alias: `v${index}`, column }));
  const keyAliases = keyColumns.map((_, index) => `k${index}`);
  const sortAliases = sorts.map((_, index) => `s${index}`);
  const expressions = [
    ...values.map(({ alias, column }) => `${selectTextOf(column)} AS ${quoteIdent(alias)}`),
    ...keyColumns.map(
      (column, index) =>
        `(${keyComparableOf(column).expression})::text AS ${quoteIdent(`k${index}`)}`,
    ),
    ...sorts.map((sort, index) => `(${sort.expression})::text AS ${quoteIdent(`s${index}`)}`),
  ];
  const plan: RowPlan = { keyAliases, sortAliases, values };
  return { list: expressions.length > 0 ? expressions.join(", ") : "1", plan };
};

const textOf = (row: TextRow, alias: string) => row[alias] ?? null;

/** Maps a result row to an `SourceRow` (canonical id + normalized values by column name). */
export const readRow = (plan: RowPlan, row: TextRow): SourceRow => {
  const values: Record<string, JsonValue> = {};
  for (const { alias, column } of plan.values) {
    values[column.column] = valueFromText(column, textOf(row, alias));
  }
  const keyTexts = plan.keyAliases.map((alias) => textOf(row, alias));
  // A NULL key part (possible only on views with a designated key) leaves the row unaddressable.
  const id = keyTexts.length === 0 || keyTexts.includes(null) ? null : encodeRecordId(keyTexts);
  return { id, values };
};

/** ` WHERE a AND b` of the conditions that constrain anything; empty when none does. */
export const whereClause = (parts: readonly (string | null)[]) => {
  const present = parts.filter((part) => part !== null);
  return present.length === 0 ? "" : ` WHERE ${present.join(" AND ")}`;
};

const sortTermsOf = (query: Pick<ListQuery, "object" | "sorts">): SortTerm[] => {
  if (query.sorts.length > MAX_SORTS) {
    throw validationError(`Too many sorts (max ${MAX_SORTS}).`);
  }
  return query.sorts.map((sort) => {
    if (sort.direction !== "asc" && sort.direction !== "desc") {
      throw validationError(`Invalid sort direction for "${sort.column}".`, sort.column);
    }
    return { ...comparableOf(columnOf(query.object, sort.column)), direction: sort.direction };
  });
};

const orderClause = (sorts: readonly SortTerm[], key: readonly { expression: string }[]) => {
  const terms = [
    ...sorts.map(
      (sort) =>
        `${sort.expression} ${sort.direction === "asc" ? "ASC NULLS LAST" : "DESC NULLS FIRST"}`,
    ),
    ...key.map((part) => `${part.expression} ASC`),
  ];
  return terms.length === 0 ? "" : ` ORDER BY ${terms.join(", ")}`;
};

/**
 * A keyless list's tiebreak after its sorts: each selected column's text, as selected, in byte
 * order (`COLLATE "C"`: no two different texts compare equal). The order is then total over what
 * a row reads as, so every page of an offset-paged read sees the one order: rows it still ties
 * read exactly alike, and which of them a page holds can't be told apart.
 */
const selectedTextOrder = (column: PgColumn): Comparable => ({
  cast: "text",
  expression: `(${selectTextOf(column)}) COLLATE "C"`,
  isArray: false,
});

const filterAndSearch = (params: ParamList, query: CountQuery) => {
  const context = createFilterContext(query.object, params, {
    now: query.now,
    timeZone: assertTimeZone(query.timeZone),
  });
  return [compileFilter(context, query.filter), compileSearch(context, query.search)];
};

/**
 * `SELECT … ORDER BY sorts…, key… LIMIT limit + 1`, after the cursor when one is given. A keyless
 * object orders by its selected texts after the sorts (`selectedTextOrder`) and pages by offset.
 */
export const compileList = (query: ListQuery): CompiledList => {
  if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MAX_LIST_LIMIT) {
    throw validationError(`Page size must be between 1 and ${MAX_LIST_LIMIT}.`);
  }
  const params = createParamList();
  const sorts = sortTermsOf(query);
  const keyColumns = keyColumnsOf(query.object);
  const { list, plan } = selectPlan(query.object, query.select, sorts);
  const tiebreak =
    keyColumns?.map(keyComparableOf) ?? plan.values.map(({ column }) => selectedTextOrder(column));
  const signature = cursorSignature(sorts, tiebreak);
  const position =
    query.cursor === null
      ? null
      : decodeCursor(query.cursor, {
          keyCount: keyColumns?.length ?? null,
          signature,
          sortCount: sorts.length,
        });
  const conditions = filterAndSearch(params, query);
  if (position?.kind === "keyset") {
    conditions.push(keysetPredicate(params, sorts, tiebreak, position));
  }
  const limit = params.bind(String(query.limit + 1), "int8");
  const offset =
    position?.kind === "offset" ? ` OFFSET ${params.bind(String(position.offset), "int8")}` : "";
  const text = `SELECT ${list} FROM ${tableOf(query.object)}${whereClause(conditions)}${orderClause(sorts, tiebreak)} LIMIT ${limit}${offset}`;
  return { limit: query.limit, params: params.values, plan, position, signature, text };
};

/**
 * The cursor for the page after `rows` (the rows `compileList`'s statement returned, including
 * the extra one), or null on the last page.
 */
export const nextCursorOf = (compiled: CompiledList, rows: readonly TextRow[]) => {
  if (rows.length <= compiled.limit) {
    return null;
  }
  const last = rows[compiled.limit - 1];
  if (!last) {
    return null;
  }
  const { keyAliases, sortAliases } = compiled.plan;
  if (keyAliases.length === 0) {
    const offset =
      (compiled.position?.kind === "offset" ? compiled.position.offset : 0) + compiled.limit;
    return offset > MAX_CURSOR_OFFSET
      ? null
      : encodeCursor({ kind: "offset", offset }, compiled.signature);
  }
  return encodeCursor(
    {
      key: keyAliases.map((alias) => textOf(last, alias) ?? ""),
      kind: "keyset",
      sorts: sortAliases.map((alias) => textOf(last, alias)),
    },
    compiled.signature,
  );
};

/** `count(*)` over at most `cap + 1` matching rows. */
export const compileCappedCount = (query: CountQuery, cap: number): SqlQuery => {
  if (!Number.isInteger(cap) || cap < 1 || cap > MAX_COUNT_CAP) {
    throw validationError(`Count cap must be between 1 and ${MAX_COUNT_CAP}.`);
  }
  const params = createParamList();
  const where = whereClause(filterAndSearch(params, query));
  const limit = params.bind(String(cap + 1), "int8");
  return {
    params: params.values,
    text: `SELECT count(*)::text AS "n" FROM (SELECT 1 FROM ${tableOf(query.object)}${where} LIMIT ${limit}) AS capped`,
  };
};

/**
 * The planner's row estimates (`pg_class.reltuples`, summed over partitions and inheritance
 * children) of the relations `roots` selects (a query of one oid column): `relid` (int8) and
 * `rows` (float8, -1 when never analyzed) per root. A relation that holds no rows of its own (a
 * view) has none.
 */
export const rowEstimatesSql = (roots: string) => `WITH RECURSIVE tree AS (
  SELECT root.oid::oid AS root, root.oid::oid AS relid FROM (${roots}) AS root(oid)
  UNION ALL
  SELECT t.root, i.inhrelid FROM tree t JOIN pg_catalog.pg_inherits i ON i.inhparent = t.relid
)
SELECT t.root::int8 AS relid,
  (CASE WHEN bool_or(c.reltuples >= 0) THEN sum(greatest(c.reltuples, 0)) ELSE -1 END)::float8 AS rows
FROM tree t JOIN pg_catalog.pg_class c ON c.oid = t.relid
WHERE c.relkind IN ('r', 'm', 'f')
GROUP BY t.root`;

/**
 * The planner's row estimate for an object (`rowEstimatesSql`) as `n`: -1 when never analyzed;
 * no row for a view, or a table that is gone.
 */
export const compileRowEstimate = (object: ObjectBinding): SqlQuery => ({
  params: [],
  text: `SELECT estimate.rows::text AS "n" FROM (${rowEstimatesSql(`SELECT to_regclass(${quoteLiteral(tableOf(object))})`)}) AS estimate`,
});

/** Rows by record id (any order). */
export const compileGetMany = (
  object: ObjectBinding,
  recordIds: readonly string[],
  select: readonly string[],
): PlannedQuery => {
  const params = createParamList();
  const membership = recordMembership(params, object, recordIds);
  const { list, plan } = selectPlan(object, select);
  return {
    params: params.values,
    plan,
    text: `SELECT ${list} FROM ${tableOf(object)} WHERE ${membership}`,
  };
};

/**
 * Rows by record id, locked for this transaction: `FOR NO KEY UPDATE` (the lock an UPDATE of
 * non-key columns takes) for what an update reads first, so the values it reports as "before" are
 * the ones it replaces; `FOR UPDATE` for what a delete removes. Ordered by the key: the lock is
 * taken above the sort, row by row in key order, so two writes locking overlapping rows always
 * meet in the same order and can't deadlock.
 */
export const compileLockRows = (
  object: ObjectBinding,
  recordIds: readonly string[],
  select: readonly string[],
  strength: "FOR NO KEY UPDATE" | "FOR UPDATE",
): PlannedQuery => {
  const compiled = compileGetMany(object, recordIds, select);
  const key = (keyColumnsOf(object) ?? []).map(keyComparableOf);
  return { ...compiled, text: `${compiled.text}${orderClause([], key)} ${strength}` };
};

/** The alias `compileMatchIds` returns each requested id under. */
export const REQUESTED_ALIAS = "requested";

/** Names inside `compileMatchIds`' id list, chosen not to collide with real column names. */
const MATCH_ALIAS = quoteIdent("~match");
const matchColumn = (name: string) => `${MATCH_ALIAS}.${quoteIdent(`~${name}`)}`;

/**
 * Each requested id next to the row it names, compared the way the database compares the key
 * (`"01"` finds the row whose id is `1`, an upper-case uuid its row): the ids are unnested as
 * text, one array per key column, and joined on the key with each part cast back to the column's
 * type. One statement however many ids; ids with no row are absent from the result.
 */
export const compileMatchIds = (
  object: ObjectBinding,
  recordIds: readonly string[],
  select: readonly string[],
): PlannedQuery => {
  const params = createParamList();
  const parts = keyPartsOf(object, recordIds);
  const requested = params.bindList(recordIds, "text");
  const lists = parts.map((part) => params.bindList(part.texts, "text"));
  const names = ["requested", ...parts.map((_, index) => `k${index}`)].map((name) =>
    quoteIdent(`~${name}`),
  );
  const on = parts
    .map(({ comparable }, index) => {
      const text = matchColumn(`k${index}`);
      return `${comparable.expression} = ${comparable.cast === "text" ? text : `${text}::${comparable.cast}`}`;
    })
    .join(" AND ");
  const { list, plan } = selectPlan(object, select);
  return {
    params: params.values,
    plan,
    text: `SELECT ${matchColumn("requested")} AS ${quoteIdent(REQUESTED_ALIAS)}, ${list} FROM unnest(${[requested, ...lists].join(", ")}) AS ${MATCH_ALIAS}(${names.join(", ")}) JOIN ${tableOf(object)} ON ${on}`,
  };
};

/** The alias `compileMatchValues` returns each requested value's place in its list under. */
export const MATCHED_AT_ALIAS = "at";

/**
 * Each requested value's place in the list (from 0) next to at most `MATCHES_PER_VALUE` rows whose
 * `column` holds it, compared the way the database compares the column (each value cast to its
 * type, as `compileMatchIds` compares a key). Each value looks its rows up on its own (`LATERAL`),
 * so a value thousands of rows hold reads two of them. A list-valued column matches nothing.
 */
export const compileMatchValues = (
  object: ObjectBinding,
  column: string,
  values: readonly JsonValue[],
  select: readonly string[],
): PlannedQuery => {
  const target = columnOf(object, column);
  if (target.isArray) {
    throw validationError(`"${column}" holds lists, so rows can't be matched by it.`, column);
  }
  const params = createParamList();
  const texts = params.bindList(
    values.map((value) => valueToParam(target, value)),
    "text",
  );
  const { cast, expression } = comparableOf(target);
  const text = matchColumn("requested");
  const limit = params.bind(String(MATCHES_PER_VALUE), "int8");
  const { list, plan } = selectPlan(object, select);
  return {
    params: params.values,
    plan,
    text: `SELECT (${matchColumn("at")} - 1)::text AS ${quoteIdent(MATCHED_AT_ALIAS)}, ${list} FROM unnest(${texts}) WITH ORDINALITY AS ${MATCH_ALIAS}(${quoteIdent("~requested")}, ${quoteIdent("~at")}) CROSS JOIN LATERAL (SELECT * FROM ${tableOf(object)} WHERE ${expression} = ${cast === "text" ? text : `${text}::${cast}`} LIMIT ${limit}) AS ${quoteIdent("~row")}`,
  };
};

const assignments = (
  params: ParamList,
  object: ObjectBinding,
  values: Readonly<Record<string, JsonValue>>,
) =>
  Object.entries(values).map(([name, value]) => {
    const column = columnOf(object, name);
    return {
      column,
      placeholder: params.bind(valueToParam(column, value), column.cast, column.isArray),
    };
  });

const returningAll = (object: ObjectBinding) =>
  selectPlan(
    object,
    object.columns.map((column) => column.column),
  );

/**
 * The record id insert values name, when they give every key column a value (an explicit id):
 * each part as the value's text, encoded as a record id. Null when the key is left to defaults.
 */
export const explicitIdOf = (
  object: ObjectBinding,
  values: Readonly<Record<string, JsonValue>>,
) => {
  const texts: string[] = [];
  for (const column of keyColumnsOf(object) ?? []) {
    const value = values[column.column];
    const text = value === undefined ? null : valueToParam(column, value);
    if (text === null) {
      return null;
    }
    texts.push(text);
  }
  return texts.length === 0 ? null : encodeRecordId(texts);
};

/** `INSERT` of the given columns only (defaults and identities apply), returning the row. */
export const compileInsert = (
  object: ObjectBinding,
  values: Readonly<Record<string, JsonValue>>,
): PlannedQuery => {
  const params = createParamList();
  const assigned = assignments(params, object, values);
  const { list, plan } = returningAll(object);
  const target = tableOf(object);
  const text =
    assigned.length === 0
      ? `INSERT INTO ${target} DEFAULT VALUES RETURNING ${list}`
      : `INSERT INTO ${target} (${assigned.map(({ column }) => quoteIdent(column.column)).join(", ")}) VALUES (${assigned.map(({ placeholder }) => placeholder).join(", ")}) RETURNING ${list}`;
  return { params: params.values, plan, text };
};

/** `UPDATE … WHERE key = id RETURNING …`; the writer requires exactly one row. */
export const compileUpdate = (
  object: ObjectBinding,
  recordId: string,
  values: Readonly<Record<string, JsonValue>>,
): PlannedQuery => {
  const params = createParamList();
  const assigned = assignments(params, object, values);
  if (assigned.length === 0) {
    throw validationError("Nothing to update.");
  }
  const membership = recordMembership(params, object, [recordId]);
  const { list, plan } = returningAll(object);
  const setList = assigned
    .map(({ column, placeholder }) => `${quoteIdent(column.column)} = ${placeholder}`)
    .join(", ");
  return {
    params: params.values,
    plan,
    text: `UPDATE ${tableOf(object)} SET ${setList} WHERE ${membership} RETURNING ${list}`,
  };
};

/**
 * A delete of the rows with these ids. `lockRows` locks them first (`FOR UPDATE`, in key order,
 * as an update's read locks its rows: the two never deadlock) and returns their keys, and
 * `plainRemove` then deletes them; a relation that can't lock rows (0A000, 42809) is deleted from
 * with `remove`, which locks rows in the order it meets them and returns the key of each row it
 * removed, so the writer learns exactly what went (and can refuse a delete that matched more rows
 * than it was asked to). A view whose `ON DELETE … DO INSTEAD` rule has no `RETURNING` (a
 * soft-delete view, say) refuses that (0A000); for it, `check` selects the keys first and
 * `plainRemove` deletes without `RETURNING`, in one transaction.
 */
interface CompiledDelete {
  /** Selects the keys of the rows the delete would remove (the fallback's first statement). */
  check: PlannedQuery;
  /** Selects the rows' keys, each row locked `FOR UPDATE`, in key order. */
  lockRows: PlannedQuery;
  /** The delete without `RETURNING`. */
  plainRemove: SqlQuery;
  /** The delete, returning the removed rows' keys. */
  remove: PlannedQuery;
}

/** The delete of the rows with these ids, without `RETURNING`. */
export const compilePlainDelete = (
  object: ObjectBinding,
  recordIds: readonly string[],
): SqlQuery => {
  const params = createParamList();
  const membership = recordMembership(params, object, recordIds);
  return { params: params.values, text: `DELETE FROM ${tableOf(object)} WHERE ${membership}` };
};

export const compileDelete = (
  object: ObjectBinding,
  recordIds: readonly string[],
): CompiledDelete => {
  const plainRemove = compilePlainDelete(object, recordIds);
  const { list, plan } = selectPlan(object, []);
  return {
    check: compileGetMany(object, recordIds, []),
    lockRows: compileLockRows(object, recordIds, [], "FOR UPDATE"),
    plainRemove,
    remove: { ...plainRemove, plan, text: `${plainRemove.text} RETURNING ${list}` },
  };
};

/**
 * How far `columns` are from being a key: rows with a NULL part (`nulls`), and rows beyond the
 * first for each value they share (`duplicates`, counted over rows with no NULL part). Values
 * compare as record ids do (`keyComparableOf`), so json and unmodelled types compare by text.
 */
export const compileKeyCheck = (object: ObjectBinding, columns: readonly string[]): SqlQuery => {
  const parts = uniqueColumns(object, columns).map(keyComparableOf);
  const [single] = parts;
  if (!single) {
    throw validationError("Choose at least one key column.");
  }
  const anyNull = parts.map((part) => `${part.expression} IS NULL`).join(" OR ");
  const complete = `NOT (${anyNull})`;
  const value =
    parts.length === 1 ? single.expression : `(${parts.map((part) => part.expression).join(", ")})`;
  return {
    params: [],
    text: `SELECT count(*) FILTER (WHERE ${anyNull})::text AS "nulls",
  (count(*) FILTER (WHERE ${complete}) - count(DISTINCT ${value}) FILTER (WHERE ${complete}))::text AS "duplicates"
FROM ${tableOf(object)}`,
  };
};
