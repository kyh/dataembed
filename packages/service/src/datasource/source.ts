// A reader only ever sees column names from our metadata, never user-typed identifiers, and still
// re-checks each against the binding.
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
import type { KeyColumns } from "@repo/contract/object/object-schema";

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

export interface ColumnBinding {
  column: string;
  isArray: boolean;
  kind: ColumnKind;
  sourceType: string;
}

export interface ObjectBinding {
  columns: ColumnBinding[];
  /** Key columns in order; null ⇒ rows have no stable id (read-only object). */
  primaryKey: KeyColumns | null;
  schema: string;
  table: string;
}

export interface SourceCondition {
  column: string;
  operator: FilterOperator;
  value: string | string[];
}

export interface SourceFilter {
  conditions: readonly (SourceCondition | SourceFilter)[];
  join: FilterJoin;
}

export interface SourceSort {
  column: string;
  direction: SortDirection;
}

export interface ListQuery {
  cursor: string | null;
  filter: SourceFilter | null;
  limit: number;
  /** The query's moment: relative dates ("-7 days") count from it, so one call agrees with itself. */
  now: Date;
  object: ObjectBinding;
  search: { columns: string[]; text: string } | null;
  select: string[];
  sorts: SourceSort[];
  timeZone: string;
}

export type CountQuery = Pick<ListQuery, "filter" | "now" | "object" | "search" | "timeZone">;

export interface AggregateGroup {
  bucket: TimeBucket | null;
  column: string;
}

export type AggregateMeasure =
  | { fn: "count" }
  | { column: string; fn: Exclude<AggregateFunction, "count"> };

export interface AggregateQuery extends CountQuery {
  /** At most 2; none: one group of every row. */
  groupBy: AggregateGroup[];
  limit: number;
  measures: AggregateMeasure[];
  /** By the groups' values, or by the first measure; ties and NULLs keep the groups' order. */
  sort: AggregateSort;
}

/** A sum a number can't hold exactly stays text, as does a date's least or most. */
export interface AggregateRow {
  keys: AggregateKey[];
  values: AggregateValue[];
}

export interface AggregateResult {
  rows: AggregateRow[];
  truncated: boolean;
}

export interface SourceRow {
  id: string | null;
  values: Record<string, JsonValue>;
}

export interface CountResult {
  count: number;
  /** False for estimates (no filter) and capped counts (`count` is then the cap). */
  exact: boolean;
}

export interface KeyCheck {
  duplicates: number;
  nulls: number;
}

export interface MatchedId {
  requested: string;
  row: SourceRow;
}

export interface MatchedValue {
  at: number;
  row: SourceRow;
}

/** How many rows `matchValues` reads per value at most: enough to tell one from several. */
export const MATCHES_PER_VALUE = 2;

export interface IntrospectedColumnDetail extends IntrospectedColumn {
  comment: string | null;
  defaultExpression: string | null;
  /** An insert that leaves it out still fills it: it has a default, or is identity or generated. */
  hasDefault: boolean;
  enumValues: string[] | null;
  isUpdatable: boolean;
  kind: ColumnKind;
}

export interface IntrospectedTableDetail extends Omit<IntrospectedTable, "columns"> {
  columns: IntrospectedColumnDetail[];
}

export interface StoredColumn {
  isArray: boolean;
  name: string;
  sourceType: string;
}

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

export interface SourceReader {
  aggregate: (query: AggregateQuery) => Promise<AggregateResult>;
  checkKey: (object: ObjectBinding, columns: string[]) => Promise<KeyCheck>;
  /** An estimate without a filter; past `timeoutMs` (or the source's own, if shorter), a `timeout`. */
  count: (query: CountQuery, options: { cap: number; timeoutMs: number }) => Promise<CountResult>;
  getMany: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<SourceRow[]>;
  introspect: (schemas: string[]) => Promise<IntrospectedTableDetail[]>;
  list: (query: ListQuery) => Promise<{ nextCursor: string | null; rows: SourceRow[] }>;
  /** One statement for any number of ids, compared as the source compares the key ("01" finds 1). */
  matchIds: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<MatchedId[]>;
  /** One statement for any number of values, however many rows hold one. */
  matchValues: (
    object: ObjectBinding,
    column: string,
    values: readonly JsonValue[],
    select: string[],
  ) => Promise<MatchedValue[]>;
  /** A failure is a result, never thrown. A schema_write source also checks it may create in `schemas`. */
  test: (schemas?: readonly string[]) => Promise<TestConnectionResult>;
}
