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

import type { CommitAnswer } from "./postgres/outcome";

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

/** What `updateMany` wrote. */
export interface UpdatedRows {
  /**
   * The updated rows as they were before the updates (canonical id → the written columns), read
   * in the same transaction under a row lock where the relation allows one, so they are exactly
   * the values the updates replaced.
   */
  before: ReadonlyMap<string, AdapterRow>;
  /** The rows after the updates, in the order given. */
  rows: AdapterRow[];
}

/** What `delete` removed. */
export interface DeletedRows {
  count: number;
  /** Canonical ids of the rows it removed. */
  recordIds: string[];
}

/** A write's transaction, as `txid_status` knows it (see `postgres/outcome.ts`). */
export interface WriteContext {
  /** The server it runs on: `sys:<system identifier>`, or its endpoint. */
  identity: string;
  /** `txid_current()`, epoch-qualified, decimal. */
  xid: string;
}

/** Options of a write (`insert`, `updateMany`, `delete`) that returns `T`. */
export interface WriteOptions<T> {
  /**
   * Runs inside the write's transaction once every row it writes is locked and written and its
   * deferred constraints are checked (a deferred unique key makes an INSERT wait there for a
   * DELETE of its key in flight), right before COMMIT, with what the write wrote and its
   * transaction: the record service records the write's intent there (`crm/bookkeeping.ts`), which
   * takes its place in the order of record writes, so writes of the same row are ordered as the
   * database applied them. When it throws, the write rolls back and its error is rethrown as it
   * was thrown.
   */
  beforeCommit?: (written: T, transaction: WriteContext) => Promise<void>;
}

/** One row `insert` wrote. */
export interface InsertedRow {
  /**
   * Whether the INSERT provably made a new row: the relation is a base table without rules, or
   * the values named an id no row had and the row came back under it. A view's trigger or a
   * rule may have turned it into an update of an existing row, or rewritten the key.
   */
  fresh: boolean;
  row: AdapterRow;
}

/**
 * A transaction's state as one read on a dedicated connection found it, and the server it read
 * it from (see `postgres/outcome.ts`).
 */
type CommitCheck = (xid: string) => Promise<CommitAnswer>;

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
   * Runs `work` with `check`: one read of a transaction's state each (`commitStatus`), on one
   * dedicated connection to the source opened for it (the recovery sweep's).
   */
  checkCommits: <T>(work: (check: CommitCheck) => Promise<T>) => Promise<T>;
  /**
   * Deletes by record id; returns how many rows were deleted and their canonical ids. Locks the
   * rows in key order, so a delete and an update of overlapping rows can't deadlock, then takes
   * the object's key exclusively (a read-write source; a relation that can't lock rows takes it
   * first). When the key matches more rows than ids were given (a designated key that isn't
   * unique), nothing is deleted and it throws.
   */
  delete: (
    object: ObjectBinding,
    recordIds: string[],
    options?: WriteOptions<DeletedRows>,
  ) => Promise<DeletedRows>;
  getMany: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<AdapterRow[]>;
  /**
   * Inserts rows (each with the given columns only: defaults and identities apply) in one
   * transaction, all or none, and returns them in order, under the object's key: shared, or
   * exclusive when a row names its id. Rows naming every key column (an explicit id) are first
   * looked up: an id that already has a row, or that two rows name, fails it CONFLICT, inserting
   * nothing. A row that comes back without a usable id (a NULL key part, or an id too long to
   * write to) rolls every insert back and throws.
   */
  insert: (
    object: ObjectBinding,
    rows: readonly Record<string, JsonValue>[],
    options?: WriteOptions<InsertedRow[]>,
  ) => Promise<InsertedRow[]>;
  introspect: (schemas: string[]) => Promise<IntrospectedTableDetail[]>;
  list: (query: ListQuery) => Promise<{ nextCursor: string | null; rows: AdapterRow[] }>;
  /**
   * The rows these ids name, each next to the id that found it, compared the way the database
   * compares the key (so `"01"` finds the row `1`): one statement for any number of ids. Ids
   * with no row are left out.
   */
  matchIds: (object: ObjectBinding, recordIds: string[], select: string[]) => Promise<MatchedId[]>;
  /**
   * The rows these ids name, as `matchIds` finds them (canonical ids in one batch, the rest
   * matched the way the database compares the key), in one `READ ONLY` transaction holding the
   * object's key shared (a read-write source): what a write without a source part proves its
   * records with. When any was found, `atProof` runs before the transaction ends (the write takes
   * its place in the order of record writes there), so a delete of those records either
   * committed before the lookup or waits for it. Once `atProof` returned the prove stands,
   * however its COMMIT ends; when it throws, its error is rethrown as it was thrown.
   */
  proveRecords: (
    object: ObjectBinding,
    recordIds: string[],
    select: string[],
    atProof: () => Promise<void>,
  ) => Promise<MatchedId[]>;
  test: () => Promise<TestConnectionResult>;
  /**
   * Updates several rows in one transaction, each by id; every update must match exactly one row
   * or nothing changes (an update with no values only checks its row is there). The rows are
   * locked first, in key order, so overlapping bulk updates can't deadlock, and ordered against
   * deletes by those locks. A relation that can't lock rows takes the object's key exclusively
   * instead (a read-write source), so its writes serialize. Returns the rows after the updates,
   * in the order given, and the updated rows as they were before them (every one of them: a row
   * created again under its id while the lock was awaited is read again).
   */
  updateMany: (
    object: ObjectBinding,
    updates: RowUpdate[],
    options?: WriteOptions<UpdatedRows>,
  ) => Promise<UpdatedRows>;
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
interface DdlOutcome {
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
