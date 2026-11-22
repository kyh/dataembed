import type {
  IntrospectedColumn,
  IntrospectedTable,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";
import type {
  FilterJoin,
  FilterOperator,
  SortDirection,
} from "@repo/contract/filter/filter-schema";
import type { KeyColumns } from "@repo/contract/object/object-schema";
import type { TableConstraint, TableStructure } from "@repo/contract/object/structure-schema";
import type {
  AggregateFunction,
  AggregateKey,
  AggregateSort,
  AggregateValue,
  TimeBucket,
} from "@repo/contract/record/aggregate-schema";
import type { RecordTotal } from "@repo/contract/record/record-schema";
import type { JsonValue } from "@repo/contract/value/value-schema";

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
  keyColumns: KeyColumns | null;
  schema: string;
  table: string;
}

export interface SourceCondition {
  column: string;
  operator: FilterOperator;
  /** Keys into a json column: the condition is on the text at them. */
  path?: readonly string[];
  value: string | string[];
}

/** Holds when a record of `target` the reference points to meets `condition`. */
export interface RelatedCondition {
  condition: SourceCondition;
  /** Each reference column, and the target column it holds a value of. */
  on: readonly { column: string; target: string }[];
  target: ObjectBinding;
}

/** A person's own boolean expression, run only in a read: Postgres checks it (`checkSqlConditions`). */
export interface SqlCondition {
  sql: string;
}

export interface SourceFilter {
  conditions: readonly (RelatedCondition | SourceCondition | SourceFilter | SqlCondition)[];
  join: FilterJoin;
}

interface SourceSort {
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
interface AggregateRow {
  keys: AggregateKey[];
  values: AggregateValue[];
}

interface AggregateResult {
  rows: AggregateRow[];
  truncated: boolean;
}

export interface SourceRow {
  id: string | null;
  values: Record<string, JsonValue>;
}

interface KeyCheck {
  duplicates: number;
  nulls: number;
}

export interface MatchedId {
  requested: string;
  row: SourceRow;
}

interface MatchedValue {
  at: number;
  row: SourceRow;
}

/** How many rows `matchValues` reads per value at most: enough to tell one from several. */
export const MATCHES_PER_VALUE = 2;

export interface IntrospectedColumnDetail extends IntrospectedColumn {
  comment: string | null;
  /** An insert that leaves it out still fills it: it has a default, or is identity or generated. */
  hasDefault: boolean;
  enumValues: string[] | null;
  isUpdatable: boolean;
  kind: ColumnKind;
}

export interface IntrospectedTableDetail extends Omit<IntrospectedTable, "columns"> {
  columns: IntrospectedColumnDetail[];
}

type ForeignKeyConstraint = Extract<TableConstraint, { type: "foreign_key" }>;

/** A foreign key as the catalogs name its target: which object that is, the source can't know. */
export type SourceConstraint =
  | Exclude<TableConstraint, { type: "foreign_key" }>
  | (Omit<ForeignKeyConstraint, "references"> & {
      references: Omit<ForeignKeyConstraint["references"], "object">;
    });

export interface SourceTableStructure extends Omit<TableStructure, "constraints" | "enums"> {
  constraints: SourceConstraint[];
  /** `typeSchema` and `typeName` name the enum for DDL; reads show only `type`. */
  enums: (TableStructure["enums"][number] & { typeName: string; typeSchema: string })[];
}

export interface SourceReader {
  aggregate: (query: AggregateQuery) => Promise<AggregateResult>;
  checkKey: (object: ObjectBinding, columns: string[]) => Promise<KeyCheck>;
  /** An estimate without a filter; past `timeoutMs` (or the source's own, if shorter), a `timeout`. */
  count: (query: CountQuery, options: { cap: number; timeoutMs: number }) => Promise<RecordTotal>;
  getMany: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<SourceRow[]>;
  /** `truncated`: the schemas hold more tables than it reads, so a table it left out may still be there. */
  introspect: (
    schemas: string[],
  ) => Promise<{ tables: IntrospectedTableDetail[]; truncated: boolean }>;
  /** `offset` is where the page starts when it pages by offset (a keyless table), else 0. */
  list: (
    query: ListQuery,
  ) => Promise<{ nextCursor: string | null; offset: number; rows: SourceRow[] }>;
  /** One statement for any number of ids, compared as the source compares the key ("01" finds 1). */
  matchIds: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<MatchedId[]>;
  /** One statement for any number of values, however many rows hold one. */
  matchValues: (
    object: ObjectBinding,
    column: string,
    values: readonly JsonValue[],
    select: string[],
  ) => Promise<MatchedValue[]>;
  /** Null when the table is gone, or its schema is out of the role's reach. */
  structure: (schema: string, table: string) => Promise<SourceTableStructure | null>;
  /** A failure is a result, never thrown. A schema_write source also checks it may create in `schemas`. */
  test: (schemas?: readonly string[]) => Promise<TestConnectionResult>;
}
