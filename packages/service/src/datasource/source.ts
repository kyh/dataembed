/**
 * The neutral seam between the CRM and a data source's records: what the record service asks of
 * a source (`SourceReader`), in the terms it resolves attributes to. The record service turns
 * attribute ids into columns (and overlay conditions into record-id sets) before calling a
 * reader, so a reader only ever sees column names that came from our metadata — never
 * user-typed identifiers — and still re-checks each one against the binding. Nothing here knows
 * how a kind reaches its database (`./postgres` does, for every shipped kind).
 */
import type { AttributeType } from "@repo/contract/crm/attribute-schema";
import type { FilterJoin, FilterOperator, SortDirection } from "@repo/contract/crm/filter-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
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

/** One column of an object, as its kind's type map binds it (`SourceTypeMap.bindColumn`). */
export interface ColumnBinding {
  column: string;
  isArray: boolean;
  kind: ColumnKind;
  /** The column's type as its source's kind spells it (`attribute.source_type`). */
  sourceType: string;
}

export interface ObjectBinding {
  columns: ColumnBinding[];
  /** Key columns in order; null ⇒ rows have no stable id (read-only object). */
  primaryKey: string[] | null;
  schema: string;
  table: string;
}

export type SourceCondition =
  | { column: string; kind: "column"; operator: FilterOperator; value: string | string[] }
  /** Restricts to (or, negated, excludes) these record ids — how overlay filters push down. */
  | { kind: "records"; negate: boolean; recordIds: string[] };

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

export interface IntrospectedColumnDetail extends IntrospectedColumn {
  /** The column's `COMMENT`, if any (a natural attribute description). */
  comment: string | null;
  defaultExpression: string | null;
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

/** How a kind's column types become attribute types and bindings. */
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
  /** Connects and reports the server and what to fix; a failure is a result, never thrown. */
  test: () => Promise<TestConnectionResult>;
}
