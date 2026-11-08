/**
 * The neutral seam between the CRM and a data source's records: what the record service asks of
 * a source (`SourceReader`), in the terms it resolves attributes to. The record service turns
 * attribute ids into columns before calling a reader, so a reader only ever sees column names
 * that came from our metadata — never user-typed identifiers — and still re-checks each one
 * against the binding. Nothing here knows how it reaches the database (`./postgres` does).
 */
import type { AttributeType } from "@repo/contract/crm/attribute-schema";
import type { FilterJoin, FilterOperator, SortDirection } from "@repo/contract/crm/filter-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type {
  AggregateFunction,
  AggregateKey,
  AggregateSort,
  AggregateValue,
  TimeBucket,
} from "@repo/contract/record/aggregate-schema";
import type {
  IntrospectedColumn,
  IntrospectedTable,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";

/** What a query needs to know about a column's values. */
export type ColumnKind =
  | "text"
  | "number"
  | "boolean"
  | "date"
  | "timestamp"
  | "uuid"
  | "enum"
  | "json"
  | "other";

/** One column of an object, as the type map binds it (`SourceTypeMap.bindColumn`). */
export interface ColumnBinding {
  column: string;
  isArray: boolean;
  kind: ColumnKind;
  /** The column's type as Postgres spells it (`attribute.source_type`). */
  sourceType: string;
}

export interface ObjectBinding {
  columns: ColumnBinding[];
  /** Key columns in order; null ⇒ rows have no stable id (read-only object). */
  primaryKey: string[] | null;
  schema: string;
  table: string;
}

export interface SourceCondition {
  column: string;
  operator: FilterOperator;
  value: string | string[];
}

/** Conditions joined by `join`; a group nests (a board column's condition on a view's filter). */
export interface SourceFilter {
  conditions: readonly (SourceCondition | SourceFilter)[];
  join: FilterJoin;
}

export interface SourceSort {
  column: string;
  direction: SortDirection;
}

export interface ListQuery {
  /** Opaque keyset cursor produced by a previous `list` with the same sorts. */
  cursor: string | null;
  filter: SourceFilter | null;
  limit: number;
  /** The query's moment: relative dates ("-7 days") count from it, so one call agrees with itself. */
  now: Date;
  object: ObjectBinding;
  /** Case-insensitive substring search OR-ed across these text columns. */
  search: { columns: string[]; text: string } | null;
  /** Columns to return (key columns are always included). */
  select: string[];
  sorts: SourceSort[];
  /** IANA zone for date operators (`eq` on a date means that calendar day in this zone). */
  timeZone: string;
}

/** What a count reads: the rows a list would, unpaged. */
export type CountQuery = Pick<ListQuery, "filter" | "now" | "object" | "search" | "timeZone">;

/** One way rows are grouped: by a column's value, or a date's calendar unit (in the query's zone). */
export interface AggregateGroup {
  bucket: TimeBucket | null;
  column: string;
}

/** What is measured of each group's rows: how many, or a column's sum, average, least or most. */
export type AggregateMeasure =
  | { fn: "count" }
  | { column: string; fn: Exclude<AggregateFunction, "count"> };

/** What an aggregate reads: the rows a count would, grouped, each group measured. */
export interface AggregateQuery extends CountQuery {
  /** At most 2; none: one group of every row. */
  groupBy: AggregateGroup[];
  /** Most groups returned. */
  limit: number;
  measures: AggregateMeasure[];
  /** By the groups' values, or by the first measure; ties and NULLs keep the groups' order. */
  sort: AggregateSort;
}

/**
 * A group: its value of each grouping (a bucket's first day, `YYYY-MM-DD`) and of each measure, in
 * the query's order. A sum a number can't hold exactly stays text, as does a date's least or most.
 */
export interface AggregateRow {
  keys: AggregateKey[];
  values: AggregateValue[];
}

export interface AggregateResult {
  rows: AggregateRow[];
  /** More groups matched than `limit`. */
  truncated: boolean;
}

/** A row as a source returns it: canonical record id + normalized column values. */
export interface SourceRow {
  /** Canonical record id (see `encodeRecordId`); null when the object has no key. */
  id: string | null;
  values: Record<string, JsonValue>;
}

export interface CountResult {
  count: number;
  /** False for estimates (no filter) and capped counts (`count` is then the cap). */
  exact: boolean;
}

/** How far a set of columns is from being a key: rows with an empty part, extra rows per value. */
export interface KeyCheck {
  /** Rows beyond the first for each value the columns share (`count(*) - count(DISTINCT …)`). */
  duplicates: number;
  /** Rows where any of the columns is NULL. */
  nulls: number;
}

/** One id `matchIds` found, next to the row it names. */
export interface MatchedId {
  /** The id as it was asked for (e.g. `"01"`). */
  requested: string;
  /** The row, under its canonical id (`"1"`). */
  row: SourceRow;
}

/** One value `matchValues` found, next to a row that holds it. */
export interface MatchedValue {
  /** Where the value is in the list asked for. */
  at: number;
  row: SourceRow;
}

/** How many rows `matchValues` reads per value at most: enough to tell one from several. */
export const MATCHES_PER_VALUE = 2;

export interface IntrospectedColumnDetail extends IntrospectedColumn {
  /** The column's `COMMENT`, if any (a natural attribute description). */
  comment: string | null;
  defaultExpression: string | null;
  /** An insert that leaves it out still fills it: it has a default, or is identity or generated. */
  hasDefault: boolean;
  /** Enum labels or `CHECK (col IN (...))` values, for `select` attributes. */
  enumValues: string[] | null;
  /** False for generated / identity-always columns and columns without UPDATE privilege. */
  isUpdatable: boolean;
  kind: ColumnKind;
}

export interface IntrospectedTableDetail extends Omit<IntrospectedTable, "columns"> {
  columns: IntrospectedColumnDetail[];
}

/** A column as an attribute stores it: what `SourceTypeMap.bindColumn` binds again. */
export interface StoredColumn {
  isArray: boolean;
  name: string;
  sourceType: string;
}

/** How a source's column types become attribute types and bindings. */
export interface SourceTypeMap {
  /** The attribute type a column suggests (references and CHECK lists are decided before). */
  attributeType: (column: {
    isArray: boolean;
    kind: ColumnKind;
    name: string;
    sourceType: string;
  }) => AttributeType;
  /** The binding of a stored column, without another catalog round trip. */
  bindColumn: (column: StoredColumn) => ColumnBinding;
}

/** What the record service reads of a source. */
export interface SourceReader {
  /** Groups the rows a query matches and measures each group, read-only, in one statement. */
  aggregate: (query: AggregateQuery) => Promise<AggregateResult>;
  /**
   * Checks whether `columns` could serve as the object's key: counts rows with a NULL part and
   * rows sharing a value, read-only, under the usual statement timeout.
   */
  checkKey: (object: ObjectBinding, columns: string[]) => Promise<KeyCheck>;
  /**
   * How many rows a query matches, capped at `cap` (an estimate without a filter), within
   * `timeoutMs` (or the source's own statement timeout, if shorter): past it, a `timeout`.
   */
  count: (query: CountQuery, options: { cap: number; timeoutMs: number }) => Promise<CountResult>;
  getMany: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<SourceRow[]>;
  introspect: (schemas: string[]) => Promise<IntrospectedTableDetail[]>;
  list: (query: ListQuery) => Promise<{ nextCursor: string | null; rows: SourceRow[] }>;
  /**
   * The rows these ids name, each next to the id that found it, compared the way the source
   * compares the key (so `"01"` finds the row `1`): one statement for any number of ids. Ids
   * with no row are left out.
   */
  matchIds: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<MatchedId[]>;
  /**
   * For each of `values`, at most `MATCHES_PER_VALUE` rows whose `column` holds it, compared the
   * way the source compares the column: one statement for any number of values, however many rows
   * hold one. Values no row holds are left out.
   */
  matchValues: (
    object: ObjectBinding,
    column: string,
    values: readonly JsonValue[],
    select: string[],
  ) => Promise<MatchedValue[]>;
  /**
   * Connects and reports the server and what to fix; a failure is a result, never thrown. Given
   * the schemas the source browses, a schema_write source also checks it may create in them.
   */
  test: (schemas?: readonly string[]) => Promise<TestConnectionResult>;
}
