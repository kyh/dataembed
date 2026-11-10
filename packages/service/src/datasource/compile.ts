// Identifiers come only from the `ObjectBinding` (checked by `columnOf`, quoted by `quoteIdent`);
// every value is a `$n::text::<cast>` parameter, or a text of a `$n::text::text[]` list cast the
// same way. Positional aliases (`v0…`, `k0…`, `s0…`) keep arbitrary column names from colliding.
import { MAX_SORTS } from "@repo/contract/crm/filter-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";

import { validationError } from "./errors";
import { encodeRecordId } from "./record-id";
import type { CountQuery, ListQuery, ObjectBinding, SourceRow } from "./source";
import { MATCHES_PER_VALUE } from "./source";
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
import type { ParamList, SqlParam, SqlQuery } from "./sql";
import { createParamList, quoteIdent, quoteLiteral } from "./sql";

const MAX_LIST_LIMIT = 200;
const MAX_COUNT_CAP = 1_000_000;

export type TextRow = Readonly<Record<string, string | null>>;

export interface RowPlan {
  keyAliases: string[];
  sortAliases: string[];
  values: { alias: string; column: PgColumn }[];
}

export interface PlannedQuery extends SqlQuery {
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

// `COLLATE "C"`: no two different texts compare equal, so the order is total over what a row reads
// as, and every page of an offset-paged read sees one order.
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

/** `rows` is -1 when never analyzed; a view holds no rows of its own, so has none. */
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

export const compileRowEstimate = (object: ObjectBinding): SqlQuery => ({
  params: [],
  text: `SELECT estimate.rows::text AS "n" FROM (${rowEstimatesSql(`SELECT to_regclass(${quoteLiteral(tableOf(object))})`)}) AS estimate`,
});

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

// `FOR NO KEY UPDATE`, so an update's "before" values are the ones it replaces. Locked in key order,
// so two writes locking overlapping rows meet in the same order and can't deadlock.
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

export const REQUESTED_ALIAS = "requested";

/** Names inside a statement's own lists (ids, batched values), chosen not to collide with columns. */
const MATCH_ALIAS = quoteIdent("~match");
const matchColumn = (name: string) => `${MATCH_ALIAS}.${quoteIdent(`~${name}`)}`;

/** A text read as `cast`, the way `ParamList.bind` reads a parameter. */
const textAs = (text: string, cast: string, isArray: boolean) => {
  if (isArray) {
    return `${text}::${cast}[]`;
  }
  return cast === "text" ? text : `${text}::${cast}`;
};

interface ListColumn {
  list: string;
  name: string;
}

const unnestAs = (columns: readonly ListColumn[]) =>
  `unnest(${columns.map(({ list }) => list).join(", ")}) AS ${MATCH_ALIAS}(${columns.map(({ name }) => quoteIdent(`~${name}`)).join(", ")})`;

/** Each id as given (`~requested`) and its key's parts, with the condition that joins its row. */
const idList = (params: ParamList, object: ObjectBinding, recordIds: readonly string[]) => {
  const parts = keyPartsOf(object, recordIds);
  const columns: ListColumn[] = [
    { list: params.bindList(recordIds, "text"), name: "requested" },
    ...parts.map((part, index) => ({
      list: params.bindList(part.texts, "text"),
      name: `k${index}`,
    })),
  ];
  const on = parts
    .map(
      ({ comparable }, index) =>
        `${comparable.expression} = ${textAs(matchColumn(`k${index}`), comparable.cast, false)}`,
    )
    .join(" AND ");
  return { columns, on };
};

/** Compared the way the database compares the key ("01" finds the row whose id is 1); one statement. */
export const compileMatchIds = (
  object: ObjectBinding,
  recordIds: readonly string[],
  select: readonly string[],
): PlannedQuery => {
  const params = createParamList();
  const ids = idList(params, object, recordIds);
  const { list, plan } = selectPlan(object, select);
  return {
    params: params.values,
    plan,
    text: `SELECT ${matchColumn("requested")} AS ${quoteIdent(REQUESTED_ALIAS)}, ${list} FROM ${unnestAs(ids.columns)} JOIN ${tableOf(object)} ON ${ids.on}`,
  };
};

export const MATCHED_AT_ALIAS = "at";

/** Each value looks its rows up on its own (`LATERAL`), so a value thousands of rows hold reads two. */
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

/** Each column the rows write, as a list of their values in row order: every row writes the same. */
const batchColumns = (
  params: ParamList,
  object: ObjectBinding,
  rows: readonly Readonly<Record<string, JsonValue>>[],
) => {
  const columns = new Map<string, { column: PgColumn; texts: SqlParam[] }>();
  for (const values of rows) {
    for (const [name, value] of Object.entries(values)) {
      const entry = columns.get(name) ?? { column: columnOf(object, name), texts: [] };
      entry.texts.push(valueToParam(entry.column, value));
      columns.set(name, entry);
    }
  }
  const written = [...columns.values()];
  if (written.length === 0 || written.some(({ texts }) => texts.length !== rows.length)) {
    throw validationError("Every row of a batch must write the same columns.");
  }
  return written.map(({ column, texts }, index) => ({
    column,
    list: params.bindList(texts, "text"),
    name: `c${index}`,
    value: textAs(matchColumn(`c${index}`), column.cast, column.isArray),
  }));
};

/**
 * One UPDATE for rows that write the same columns. Each list row joins the row its key names and
 * returns the id it was given (`REQUESTED_ALIAS`), so a key two rows share returns twice. A row two
 * list rows name is updated only once, so each id is listed once.
 */
export const compileUpdateBatch = (
  object: ObjectBinding,
  updates: readonly { recordId: string; values: Readonly<Record<string, JsonValue>> }[],
): PlannedQuery => {
  const params = createParamList();
  const ids = idList(
    params,
    object,
    updates.map((update) => update.recordId),
  );
  const written = batchColumns(
    params,
    object,
    updates.map((update) => update.values),
  );
  const setList = written
    .map(({ column, value }) => `${quoteIdent(column.column)} = ${value}`)
    .join(", ");
  const { list, plan } = returningAll(object);
  return {
    params: params.values,
    plan,
    text: `UPDATE ${tableOf(object)} SET ${setList} FROM ${unnestAs([...ids.columns, ...written])} WHERE ${ids.on} RETURNING ${matchColumn("requested")} AS ${quoteIdent(REQUESTED_ALIAS)}, ${list}`,
  };
};

/** One INSERT for rows that write the same columns; nothing promises RETURNING keeps their order. */
export const compileInsertBatch = (
  object: ObjectBinding,
  rows: readonly Readonly<Record<string, JsonValue>>[],
): PlannedQuery => {
  const params = createParamList();
  const written = batchColumns(params, object, rows);
  const { list, plan } = returningAll(object);
  return {
    params: params.values,
    plan,
    text: `INSERT INTO ${tableOf(object)} (${written.map(({ column }) => quoteIdent(column.column)).join(", ")}) SELECT ${written.map(({ value }) => value).join(", ")} FROM ${unnestAs(written)} RETURNING ${list}`,
  };
};

// `lockRows` then `plainRemove` normally. A relation that can't lock rows (0A000, 42809) uses
// `remove`, which returns each removed key, so the writer can refuse a delete that matched more
// than asked. A view whose DO INSTEAD rule has no RETURNING uses `check`, then `plainRemove`.
interface CompiledDelete {
  check: PlannedQuery;
  lockRows: PlannedQuery;
  plainRemove: SqlQuery;
  remove: PlannedQuery;
}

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

/** Values compare as record ids do (`keyComparableOf`), so json and unmodelled types compare by text. */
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
