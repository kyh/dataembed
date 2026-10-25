/**
 * The seam between the CRM and a Postgres database. The record service resolves attribute ids
 * to columns (and overlay conditions to record-id sets) before calling an adapter, so adapters
 * only ever see column names that came from our metadata — never user-typed identifiers — and
 * still re-check each one against the binding.
 */
import type { AttributeType } from "@repo/contract/crm/attribute-schema";
import type { FilterJoin, FilterOperator, SortDirection } from "@repo/contract/crm/filter-schema";
import type { JsonValue } from "@repo/contract/crm/value-schema";
import type {
  AccessMode,
  IntrospectedColumn,
  IntrospectedTable,
  SslMode,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";

/** What the SQL compiler needs to know about a column's values. */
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
  /**
   * Allowlisted SQL type for `$n::<cast>` parameters: a builtin name (`text`, `numeric`,
   * `uuid`, `timestamptz`, …) or a quoted enum (`"public"."deal_stage"`). Built by our code from
   * introspection, never spliced from server-provided text.
   */
  cast: string;
  column: string;
  isArray: boolean;
  kind: ColumnKind;
}

export interface ObjectBinding {
  columns: ColumnBinding[];
  /** Key columns in order; null ⇒ rows have no stable id (read-only object). */
  primaryKey: string[] | null;
  schema: string;
  table: string;
}

export type AdapterCondition =
  | { column: string; kind: "column"; operator: FilterOperator; value: string | string[] }
  /** Restricts to (or, negated, excludes) these record ids — how overlay filters push down. */
  | { kind: "records"; negate: boolean; recordIds: string[] };

export interface AdapterFilter {
  conditions: AdapterCondition[];
  join: FilterJoin;
}

export interface AdapterSort {
  column: string;
  direction: SortDirection;
}

export interface ListQuery {
  /** Opaque keyset cursor produced by a previous `list` with the same sorts. */
  cursor: string | null;
  filter: AdapterFilter | null;
  limit: number;
  object: ObjectBinding;
  /** Case-insensitive substring search OR-ed across these text columns. */
  search: { columns: string[]; text: string } | null;
  /** Columns to return (key columns are always included). */
  select: string[];
  sorts: AdapterSort[];
  /** IANA zone for date operators (`eq` on a date means that calendar day in this zone). */
  timeZone: string;
}

/** A row as the adapter returns it: canonical record id + normalized column values. */
export interface AdapterRow {
  /** Canonical record id (see `encodeRecordId`); null when the object has no key. */
  id: string | null;
  values: Record<string, JsonValue>;
}

export interface CountResult {
  count: number;
  /** False for estimates (no filter) and capped counts (`count` is then the cap). */
  exact: boolean;
}

export interface IntrospectedColumnDetail extends IntrospectedColumn {
  cast: string;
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

export interface DataSourceAdapter {
  close: () => Promise<void>;
  count: (
    query: Pick<ListQuery, "filter" | "object" | "search" | "timeZone">,
    cap: number,
  ) => Promise<CountResult>;
  /** Deletes by record id; returns how many rows were deleted. */
  delete: (object: ObjectBinding, recordIds: string[]) => Promise<number>;
  getMany: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<AdapterRow[]>;
  /** Inserts the given columns only (defaults and identities apply) and returns the new row. */
  insert: (object: ObjectBinding, values: Record<string, JsonValue>) => Promise<AdapterRow>;
  introspect: (schemas: string[]) => Promise<IntrospectedTableDetail[]>;
  list: (query: ListQuery) => Promise<{ nextCursor: string | null; rows: AdapterRow[] }>;
  test: () => Promise<TestConnectionResult>;
  /** Updates one row by id (exactly one row or it throws) and returns it. */
  update: (
    object: ObjectBinding,
    recordId: string,
    values: Record<string, JsonValue>,
  ) => Promise<AdapterRow>;
}

/** Connection settings for a customer database. The password is resolved lazily. */
export interface ExternalConnection {
  accessMode: AccessMode;
  /** Pool cache key: `<dataSourceId>:<secretVersion>`. */
  cacheKey: string;
  database: string;
  host: string;
  maxConnections: number;
  password: () => string;
  port: number;
  sslMode: SslMode;
  statementTimeoutMs: number;
  username: string;
}

/** Column types managed objects can be given; the only types DDL ever interpolates. */
export const MANAGED_DDL_TYPES = [
  "text",
  "numeric",
  "boolean",
  "date",
  "timestamptz",
  "smallint",
  "jsonb",
  "text[]",
  "uuid",
] as const;
export type ManagedDdlType = (typeof MANAGED_DDL_TYPES)[number];

/** DDL for the workspace's managed schema in our own database. */
export interface ManagedSchemaManager {
  addColumn: (options: {
    column: string;
    ddlType: ManagedDdlType;
    references: { schema: string; table: string; column: string } | null;
    schema: string;
    table: string;
  }) => Promise<void>;
  createTable: (options: { schema: string; table: string }) => Promise<void>;
  dropColumn: (options: { column: string; schema: string; table: string }) => Promise<void>;
  dropTable: (options: { schema: string; table: string }) => Promise<void>;
  ensureSchema: (schema: string) => Promise<void>;
}

/** Maps an introspected Postgres column onto a CRM attribute type. */
export type TypeMapper = (column: {
  isArray: boolean;
  kind: ColumnKind;
  name: string;
  udt: string;
}) => AttributeType;
