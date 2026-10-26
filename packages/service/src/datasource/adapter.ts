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
  /**
   * Order and compare by the column's text (`col::text`) instead of its own operators: set for
   * types whose ordering a text parameter can't reproduce (citext compares case-insensitively,
   * name in the C collation), so ORDER BY and keyset cursors always agree.
   */
  orderAsText?: boolean;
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

/** How far a set of columns is from being a key: rows with an empty part, extra rows per value. */
export interface KeyCheck {
  /** Rows beyond the first for each value the columns share (`count(*) - count(DISTINCT …)`). */
  duplicates: number;
  /** Rows where any of the columns is NULL. */
  nulls: number;
}

/** One row's changes in `updateMany`. */
export interface RowUpdate {
  recordId: string;
  values: Record<string, JsonValue>;
}

/** One id `matchIds` found, next to the row it names. */
export interface MatchedId {
  /** The id as it was asked for (e.g. `"01"`). */
  requested: string;
  /** The row, under its canonical id (`"1"`). */
  row: AdapterRow;
}

/**
 * Work a write runs inside the source's open transaction, after its statements and before COMMIT.
 * Deferred constraints are checked first (`SET CONSTRAINTS ALL IMMEDIATE`), so a violation the
 * COMMIT would raise fails the write before this runs. When it throws, the source rolls back and
 * the write rethrows that error as thrown; when it doesn't settle within the adapter's budget
 * (`beforeCommitBudgetMs`), the source rolls back with a timeout, so customer row locks are never
 * held for long. Its own effects elsewhere (another database) are its own: work that must not
 * outlive a failed COMMIT stays uncommitted until the write resolves (see
 * `crm/write-bookkeeping.ts`).
 */
export type BeforeCommit<Args extends unknown[]> = (...args: Args) => Promise<void>;

export interface DeleteOptions {
  /** Receives the canonical ids of the rows the delete removed. */
  beforeCommit?: BeforeCommit<[recordIds: string[]]>;
}

export interface InsertOptions {
  /** Receives the inserted row. */
  beforeCommit?: BeforeCommit<[row: AdapterRow]>;
}

export interface UpdateManyOptions {
  /**
   * Receives the rows after the updates (in the order given) and the updated rows as they were
   * before them (canonical id → the written columns), read with a row lock inside the same
   * transaction, so they are exactly the values the updates replaced.
   */
  beforeCommit?: BeforeCommit<[rows: AdapterRow[], before: ReadonlyMap<string, AdapterRow>]>;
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
  /**
   * Checks whether `columns` could serve as the object's key: counts rows with a NULL part and
   * rows sharing a value, in a read-only transaction under the usual statement timeout.
   */
  checkKey: (object: ObjectBinding, columns: string[]) => Promise<KeyCheck>;
  close: () => Promise<void>;
  count: (
    query: Pick<ListQuery, "filter" | "object" | "search" | "timeZone">,
    cap: number,
  ) => Promise<CountResult>;
  /**
   * Deletes by record id; returns how many rows were deleted. When the key matches more rows
   * than ids were given (a designated key that isn't unique), nothing is deleted and it throws.
   */
  delete: (object: ObjectBinding, recordIds: string[], options?: DeleteOptions) => Promise<number>;
  getMany: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<AdapterRow[]>;
  /** Inserts the given columns only (defaults and identities apply) and returns the new row. */
  insert: (
    object: ObjectBinding,
    values: Record<string, JsonValue>,
    options?: InsertOptions,
  ) => Promise<AdapterRow>;
  introspect: (schemas: string[]) => Promise<IntrospectedTableDetail[]>;
  list: (query: ListQuery) => Promise<{ nextCursor: string | null; rows: AdapterRow[] }>;
  /**
   * The rows these ids name, each next to the id that found it, compared the way the database
   * compares the key (so `"01"` finds the row `1`): one statement for any number of ids. Ids
   * with no row are left out.
   */
  matchIds: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<MatchedId[]>;
  test: () => Promise<TestConnectionResult>;
  /** Updates one row by id (exactly one row or it throws) and returns it. */
  update: (
    object: ObjectBinding,
    recordId: string,
    values: Record<string, JsonValue>,
  ) => Promise<AdapterRow>;
  /**
   * Updates several rows in one transaction, each by id; every update must match exactly one row
   * or nothing changes. Returns the rows after the update, in the order given (an update with no
   * values returns the row as it is).
   */
  updateMany: (
    object: ObjectBinding,
    updates: RowUpdate[],
    options?: UpdateManyOptions,
  ) => Promise<AdapterRow[]>;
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

/** Whether a DDL call created its table or column, or found it already there (and left it). */
export interface DdlOutcome {
  created: boolean;
}

/** DDL for the workspace's managed schema in our own database. */
export interface ManagedSchemaManager {
  /** Adds a column unless the table already has one by that name (`created: false`). */
  addColumn: (options: {
    column: string;
    ddlType: ManagedDdlType;
    references: { schema: string; table: string; column: string } | null;
    schema: string;
    table: string;
  }) => Promise<DdlOutcome>;
  /** Creates a table (id, timestamps) unless one by that name exists (`created: false`). */
  createTable: (options: { schema: string; table: string }) => Promise<DdlOutcome>;
  dropColumn: (options: { column: string; schema: string; table: string }) => Promise<void>;
  /**
   * Drops a table and the managed columns referencing it (on other tables of the schema), all in
   * one transaction: on failure nothing has changed.
   */
  dropObject: (options: {
    referenceColumns: readonly { column: string; table: string }[];
    schema: string;
    table: string;
  }) => Promise<void>;
  /** Drops a whole managed schema with everything in it (the workspace is being deleted). */
  dropSchema: (schema: string) => Promise<void>;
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
