/**
 * The Postgres `DataSourceAdapter`, used for connected databases and for the managed source
 * alike. Every call is one transaction (see transaction.ts) running statements from compile.ts;
 * rows come back as text and are normalized by normalize.ts.
 */
import type {
  AccessMode,
  TestConnectionResult,
} from "@repo/contract/data-source/data-source-schema";

import type {
  AdapterRow,
  CountResult,
  DataSourceAdapter,
  ExternalConnection,
  KeyCheck,
  ListQuery,
  ObjectBinding,
  RowUpdate,
} from "../adapter";
import { DataSourceError, notFoundError, readOnlyError, validationError } from "../errors";
import type { DataSourceSql, ExternalPoolOptions } from "../pool-cache";
import { evictExternalPool, getExternalPool, getManagedPool } from "../pool-cache";
import {
  compileCappedCount,
  compileDelete,
  compileGetMany,
  compileInsert,
  compileKeyCheck,
  compileList,
  compileRowEstimate,
  compileUpdate,
  nextCursorOf,
  readRow,
} from "./compile";
import { classifyConnectionError } from "./connect";
import { introspectSchemas } from "./introspect";
import type { SqlQuery } from "./sql";
import type { TransactionScope } from "./transaction";
import { runTransaction } from "./transaction";

/** Statement timeout for the managed source (our own database). */
export const MANAGED_STATEMENT_TIMEOUT_MS = 15_000;

export interface PostgresAdapterOptions {
  accessMode: AccessMode;
  statementTimeoutMs: number;
  /** Time zone for date filters when a query names none (default UTC). */
  timeZoneDefault?: string;
}

const firstRow = async (scope: TransactionScope, query: SqlQuery) => {
  const [row] = await scope.query(query);
  return row;
};

/** The first row's `alias` value as a number (`fallback` when absent). */
const firstNumber = async (
  scope: TransactionScope,
  query: SqlQuery,
  alias: string,
  fallback: number,
) => {
  const row = await firstRow(scope, query);
  const text = row?.[alias];
  return text === undefined || text === null ? fallback : Number(text);
};

const failedTest = (cause: unknown): TestConnectionResult => ({
  ok: false,
  ...classifyConnectionError(cause instanceof Error ? cause : new Error(String(cause))),
});

const TEST_QUERY: SqlQuery = {
  params: [],
  text: `SELECT current_setting('server_version_num') AS "version",
  (pg_is_in_recovery() OR current_setting('default_transaction_read_only') = 'on')::text AS "read_only",
  coalesce((SELECT (rolsuper OR rolbypassrls)::text FROM pg_catalog.pg_roles WHERE rolname = current_user), 'false') AS "overprivileged"`,
};

const keyNotUnique = () =>
  validationError(
    "Deleting would remove more rows than requested: this object's key isn't unique.",
  );

/** Builds an adapter over a pool the caller owns (`close` ends it). */
export const createPostgresAdapter = (
  sql: DataSourceSql,
  options: PostgresAdapterOptions,
): DataSourceAdapter => {
  const transaction = <T>(work: (scope: TransactionScope) => Promise<T>) =>
    runTransaction(sql, options, work);

  const write = <T>(work: (scope: TransactionScope) => Promise<T>) => {
    if (options.accessMode === "read_only") {
      throw readOnlyError();
    }
    return transaction(work);
  };

  const withTimeZone = <T extends { timeZone: string }>(query: T): T =>
    query.timeZone ? query : { ...query, timeZone: options.timeZoneDefault ?? "UTC" };

  const getMany = async (object: ObjectBinding, recordIds: string[], select: string[]) => {
    if (recordIds.length === 0) {
      return [];
    }
    const compiled = compileGetMany(object, recordIds, select);
    const rows = await transaction((scope) => scope.query(compiled));
    return rows.map((row) => readRow(compiled.plan, row));
  };

  const count = async (
    query: Pick<ListQuery, "filter" | "object" | "search" | "timeZone">,
    cap: number,
  ): Promise<CountResult> => {
    const capped = compileCappedCount(withTimeZone(query), cap);
    const unfiltered = (query.filter?.conditions.length ?? 0) === 0 && !query.search?.text.trim();
    return await transaction(async (scope) => {
      if (unfiltered) {
        const estimate = await firstNumber(scope, compileRowEstimate(query.object), "n", -1);
        // Small or never-analyzed tables are cheap to count exactly (at most cap + 1 rows).
        if (estimate > cap) {
          return { count: Math.round(estimate), exact: false };
        }
      }
      const counted = await firstNumber(scope, capped, "n", 0);
      return counted > cap ? { count: cap, exact: false } : { count: counted, exact: true };
    });
  };

  const checkKey = async (object: ObjectBinding, columns: string[]): Promise<KeyCheck> => {
    const compiled = compileKeyCheck(object, columns);
    const row = await runTransaction(
      sql,
      { accessMode: "read_only", statementTimeoutMs: options.statementTimeoutMs },
      (scope) => firstRow(scope, compiled),
    );
    return { duplicates: Number(row?.duplicates ?? 0), nulls: Number(row?.nulls ?? 0) };
  };

  const updateMany = async (object: ObjectBinding, updates: RowUpdate[]) => {
    if (updates.length === 0) {
      return [];
    }
    const everyColumn = object.columns.map((column) => column.column);
    // Compiled up front: a bad value fails before anything is written.
    const statements = updates.map((update) =>
      Object.keys(update.values).length === 0
        ? compileGetMany(object, [update.recordId], everyColumn)
        : compileUpdate(object, update.recordId, update.values),
    );
    return await write(async (scope) => {
      const rows: AdapterRow[] = [];
      for (const [index, compiled] of statements.entries()) {
        const result = await scope.query(compiled);
        const [row] = result;
        // Throwing inside the transaction rolls every update back: all apply, or none.
        if (result.length !== 1 || !row) {
          throw notFoundError(`Record ${updates[index]?.recordId ?? ""} not found.`);
        }
        rows.push(readRow(compiled.plan, row));
      }
      return rows;
    });
  };

  return {
    checkKey,
    close: async () => {
      await sql.end({ timeout: 2 });
    },
    count,
    delete: async (object, recordIds) => {
      if (recordIds.length === 0) {
        return 0;
      }
      const { check, remove } = compileDelete(object, recordIds);
      return await write(async (scope) => {
        const rows = await scope.query(check);
        const keys = new Set(rows.map((row) => readRow(check.plan, row).id));
        // More rows than ids (or several rows per key) means the key isn't unique.
        if (rows.length > new Set(recordIds).size || rows.length > keys.size) {
          throw keyNotUnique();
        }
        // A rule-rewritten delete reports what its rule did (often 0 rows), so the count read
        // first is the answer; more than that means rows arrived since: throwing inside the
        // transaction rolls the delete back.
        const deleted = await scope.execute(remove);
        if (deleted > rows.length) {
          throw keyNotUnique();
        }
        return rows.length;
      });
    },
    getMany,
    insert: async (object, values) => {
      const compiled = compileInsert(object, values);
      return await write(async (scope) => {
        const row = await firstRow(scope, compiled);
        if (!row) {
          throw notFoundError("The database did not return the inserted record.");
        }
        return readRow(compiled.plan, row);
      });
    },
    introspect: (schemas) => transaction((scope) => introspectSchemas(scope, schemas)),
    list: async (query) => {
      const compiled = compileList(withTimeZone(query));
      const rows = await transaction((scope) => scope.query(compiled));
      return {
        nextCursor: nextCursorOf(compiled, rows),
        rows: rows.slice(0, compiled.limit).map((row) => readRow(compiled.plan, row)),
      };
    },
    test: async (): Promise<TestConnectionResult> => {
      try {
        const facts = await transaction((scope) => firstRow(scope, TEST_QUERY));
        return {
          ok: true,
          overprivileged: facts?.overprivileged === "true",
          readOnly: facts?.read_only === "true",
          serverVersion: Number(facts?.version ?? 0),
        };
      } catch (error) {
        return failedTest(error);
      }
    },
    update: async (object, recordId, values): Promise<AdapterRow> => {
      if (Object.keys(values).length === 0) {
        const [row] = await getMany(
          object,
          [recordId],
          object.columns.map((column) => column.column),
        );
        if (!row) {
          throw notFoundError();
        }
        return row;
      }
      const compiled = compileUpdate(object, recordId, values);
      return await write(async (scope) => {
        const rows = await scope.query(compiled);
        const [row] = rows;
        // Throwing inside the transaction rolls back: a key matching several rows changes none.
        if (rows.length !== 1 || !row) {
          throw notFoundError();
        }
        return readRow(compiled.plan, row);
      });
    },
    updateMany,
  };
};

/**
 * An adapter for a customer database. Cheap to create per request: the pool behind it is resolved
 * lazily (DNS, SSRF check, pinning) and shared through the pool cache by `connection.cacheKey`.
 * A connection failure evicts that pool so the next call starts fresh. `close()` also evicts it —
 * call it when the source is deleted or its credentials change, not after each request.
 */
export const createExternalAdapter = (
  connection: ExternalConnection,
  options: ExternalPoolOptions = {},
): DataSourceAdapter => {
  const adapterOptions: PostgresAdapterOptions = {
    accessMode: connection.accessMode,
    statementTimeoutMs: connection.statementTimeoutMs,
  };
  const call = async <T>(operation: (adapter: DataSourceAdapter) => Promise<T>) => {
    try {
      const sql = await getExternalPool(connection, options);
      return await operation(createPostgresAdapter(sql, adapterOptions));
    } catch (error) {
      if (error instanceof DataSourceError && error.code === "connection") {
        await evictExternalPool(connection.cacheKey);
      }
      throw error;
    }
  };
  return {
    checkKey: (object, columns) => call((adapter) => adapter.checkKey(object, columns)),
    close: () => evictExternalPool(connection.cacheKey),
    count: (query, cap) => call((adapter) => adapter.count(query, cap)),
    delete: (object, recordIds) => call((adapter) => adapter.delete(object, recordIds)),
    getMany: (object, recordIds, select) =>
      call((adapter) => adapter.getMany(object, recordIds, select)),
    insert: (object, values) => call((adapter) => adapter.insert(object, values)),
    introspect: (schemas) => call((adapter) => adapter.introspect(schemas)),
    list: (query) => call((adapter) => adapter.list(query)),
    test: async () => {
      try {
        return await call((adapter) => adapter.test());
      } catch (error) {
        return failedTest(error);
      }
    },
    update: (object, recordId, values) =>
      call((adapter) => adapter.update(object, recordId, values)),
    updateMany: (object, updates) => call((adapter) => adapter.updateMany(object, updates)),
  };
};

/**
 * The adapter for the workspace's managed source: our own database through the shared managed
 * pool (trusted: no SSRF check), read-write. `close` is a no-op; `closeManagedPool` ends the pool.
 */
export const createManagedAdapter = (): DataSourceAdapter => ({
  ...createPostgresAdapter(getManagedPool(), {
    accessMode: "read_write",
    statementTimeoutMs: MANAGED_STATEMENT_TIMEOUT_MS,
  }),
  close: async () => {
    // The managed pool is process-wide.
  },
});
