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
  DeletedRows,
  ExternalConnection,
  KeyCheck,
  ListQuery,
  MatchedId,
  ObjectBinding,
  RowUpdate,
  UpdatedRows,
  WriteOptions,
} from "../adapter";
import {
  DataSourceError,
  notFoundError,
  queryError,
  readOnlyError,
  validationError,
} from "../errors";
import type { DataSourceSql, ExternalPoolOptions } from "../pool-cache";
import { evictExternalPool, getExternalPool, getManagedPool } from "../pool-cache";
import { assertWritableRecordId } from "../record-id";
import { keyColumnsOf } from "./binding";
import {
  compileCappedCount,
  compileDelete,
  compileGetMany,
  compileInsert,
  compileKeyCheck,
  compileList,
  compileLockRows,
  compileMatchIds,
  compileRowEstimate,
  compileUpdate,
  nextCursorOf,
  readRow,
  REQUESTED_ALIAS,
} from "./compile";
import type { RowPlan, TextRow } from "./compile";
import { classifyConnectionError, hasErrorCode } from "./connect";
import { introspectSchemas } from "./introspect";
import type { SqlQuery } from "./sql";
import type { TransactionScope } from "./transaction";
import { runTransaction } from "./transaction";

/** Statement timeout for the managed source (our own database). */
export const MANAGED_STATEMENT_TIMEOUT_MS = 15_000;

/** Runs one transaction of the adapter's when it may (e.g. once a share of the pool is free). */
export type Admit = <T>(transaction: () => Promise<T>) => Promise<T>;

export interface PostgresAdapterOptions {
  accessMode: AccessMode;
  /** Gates each transaction (the managed source's per-workspace share); none: runs at once. */
  admit?: Admit;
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

/**
 * Why a row lock can't be taken on a relation that still accepts updates: `FOR NO KEY UPDATE`
 * isn't allowed with the view's query (DISTINCT, GROUP BY, …: 0A000), or the relation kind
 * can't lock rows (a foreign table whose wrapper can't: 42809).
 */
const LOCK_UNSUPPORTED_CODES: ReadonlySet<string> = new Set(["0A000", "42809"]);

const isLockUnsupported = (error: Error) =>
  hasErrorCode(error) && LOCK_UNSUPPORTED_CODES.has(error.code);

/** A view whose `ON DELETE … DO INSTEAD` rule has no `RETURNING` refuses a `DELETE … RETURNING`. */
const isReturningUnsupported = (error: Error) => hasErrorCode(error) && error.code === "0A000";

/**
 * `work` (one write transaction), run again once if the server ended it to break a deadlock
 * (40P01): it rolled back whole, and the transaction it deadlocked with went on, so the second
 * run meets it no more. Updates and deletes lock their rows in key order and can't deadlock with
 * each other on them; a relation that can't lock rows (see `updateMany`, `deleteRows`) is written
 * in the order its statements meet the rows, and can.
 */
const onceMoreAfterDeadlock = async <T>(work: () => Promise<T>) => {
  try {
    return await work();
  } catch (error) {
    if (
      error instanceof DataSourceError &&
      error.cause instanceof Error &&
      hasErrorCode(error.cause) &&
      error.cause.code === "40P01"
    ) {
      return await work();
    }
    throw error;
  }
};

/** Runs the transaction's deferred constraint checks now (they would run at COMMIT). */
const CHECK_DEFERRED: SqlQuery = { params: [], text: "SET CONSTRAINTS ALL IMMEDIATE" };

/** A write's `beforeCommit` failure, kept so the write rethrows it as it was thrown. */
interface HookOutcome {
  failure: { error: unknown } | null;
}

const keyNotUnique = () =>
  validationError(
    "Deleting would remove more rows than requested: this object's key isn't unique.",
  );

/** Builds an adapter over a pool the caller owns (`close` ends it). */
export const createPostgresAdapter = (
  sql: DataSourceSql,
  options: PostgresAdapterOptions,
): DataSourceAdapter => {
  const admit: Admit = options.admit ?? ((run) => run());
  const transaction = <T>(work: (scope: TransactionScope) => Promise<T>) =>
    admit(() => runTransaction(sql, options, work));

  /**
   * A write transaction: `work`, then the write's `beforeCommit` (see `WriteOptions`), whose
   * failure rolls the write back and is rethrown as it was thrown, not as a database error.
   * Deferred constraints are checked before the hook (`SET CONSTRAINTS ALL IMMEDIATE`): a
   * deferred unique key's check is what makes an INSERT wait for a DELETE of its key in flight,
   * so the hook runs only once the write is ordered after every write it conflicts with.
   */
  const write = async <T>(
    work: (scope: TransactionScope) => Promise<T>,
    { beforeCommit }: WriteOptions = {},
  ) => {
    if (options.accessMode === "read_only") {
      throw readOnlyError();
    }
    const hook: HookOutcome = { failure: null };
    try {
      return await transaction(async (scope) => {
        const value = await work(scope);
        if (beforeCommit) {
          await scope.execute(CHECK_DEFERRED);
        }
        try {
          await beforeCommit?.();
        } catch (error) {
          hook.failure = { error };
          throw error;
        }
        return value;
      });
    } catch (error) {
      throw hook.failure ? hook.failure.error : error;
    }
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
    const row = await admit(() =>
      runTransaction(
        sql,
        { accessMode: "read_only", statementTimeoutMs: options.statementTimeoutMs },
        (scope) => firstRow(scope, compiled),
      ),
    );
    return { duplicates: Number(row?.duplicates ?? 0), nulls: Number(row?.nulls ?? 0) };
  };

  const updateMany = async (
    object: ObjectBinding,
    updates: RowUpdate[],
    writeOptions: WriteOptions = {},
  ): Promise<UpdatedRows> => {
    if (updates.length === 0) {
      return { before: new Map(), rows: [] };
    }
    const everyColumn = object.columns.map((column) => column.column);
    // Compiled up front: a bad value fails before anything is written.
    const statements = updates.map((update) =>
      Object.keys(update.values).length === 0
        ? compileGetMany(object, [update.recordId], everyColumn)
        : compileUpdate(object, update.recordId, update.values),
    );
    const ids = [...new Set(updates.map((update) => update.recordId))];
    const written = [...new Set(updates.flatMap((update) => Object.keys(update.values)))];
    const readOf = (lock: boolean, recordIds: readonly string[]) =>
      lock
        ? compileLockRows(object, recordIds, written)
        : compileGetMany(object, recordIds, written);
    /**
     * The order the statements run in. With the rows locked up front (in key order), as given;
     * without, sorted by record id (and as given within a record), so two such writes take their
     * row locks in the same order.
     */
    const inOrder = updates.map((_, index) => index);
    const byRecord = inOrder.toSorted((a, b) => {
      const left = updates[a]?.recordId ?? "";
      const right = updates[b]?.recordId ?? "";
      if (left === right) {
        return a - b;
      }
      return left < right ? -1 : 1;
    });
    /**
     * The updated rows as they are now, keyed by canonical id (locked unless `lock` is off). A
     * row deleted while the read waited for its lock is skipped, and one created again under its
     * id since isn't in the read's snapshot, though the UPDATE (a statement of its own) would
     * change it: missing ids are read once more, in a new snapshot. Still missing, NOT_FOUND.
     */
    const readBefore = async (scope: TransactionScope, lock: boolean) => {
      const before = new Map<string, AdapterRow>();
      const readInto = async (recordIds: readonly string[]) => {
        const read = readOf(lock, recordIds);
        for (const text of await scope.query(read)) {
          const row = readRow(read.plan, text);
          if (row.id) {
            before.set(row.id, row);
          }
        }
        return recordIds.filter((id) => !before.has(id));
      };
      const missing = await readInto(ids);
      const [gone] = missing.length > 0 ? await readInto(missing) : [];
      if (gone !== undefined) {
        throw notFoundError(`Record ${gone} not found.`);
      }
      return before;
    };
    const attempt = async (lock: boolean): Promise<UpdatedRows> => {
      const outcome = { lockUnsupported: false };
      try {
        return await write(async (scope) => {
          let before = new Map<string, AdapterRow>();
          try {
            before = await readBefore(scope, lock);
          } catch (error) {
            outcome.lockUnsupported = lock && error instanceof Error && isLockUnsupported(error);
            throw error;
          }
          const rows: AdapterRow[] = [];
          for (const index of lock ? inOrder : byRecord) {
            const compiled = statements[index];
            const result = compiled ? await scope.query(compiled) : [];
            const [row] = result;
            // Throwing inside the transaction rolls every update back: all apply, or none.
            if (!compiled || result.length !== 1 || !row) {
              throw notFoundError(`Record ${updates[index]?.recordId ?? ""} not found.`);
            }
            rows[index] = readRow(compiled.plan, row);
          }
          return { before, rows };
        }, writeOptions);
      } catch (error) {
        // A relation that can't lock rows is read without the lock, in a new transaction.
        if (outcome.lockUnsupported) {
          return await attempt(false);
        }
        throw error;
      }
    };
    return await onceMoreAfterDeadlock(async () => await attempt(true));
  };

  /**
   * Deletes the rows and returns their keys, the first way the relation accepts (each in a
   * transaction of its own; see `compileDelete`): locking its rows in key order first, so it
   * never deadlocks with an update of the same rows (which locks them in that order too); for a
   * view or foreign table that can't lock rows (0A000, 42809), locking them as the DELETE meets
   * them; for a view whose delete rule can't return rows (0A000), as before `RETURNING` was used:
   * its keys are read first and the plain delete runs after. Its rule reports what the rule did
   * (often 0 rows), so the keys read first are the answer; a row a concurrent delete removed in
   * between may be among them. A deadlock (only the unlocked ways can meet one) is retried once.
   */
  const deleteRows = async (
    object: ObjectBinding,
    recordIds: string[],
    writeOptions: WriteOptions = {},
  ): Promise<DeletedRows> => {
    if (recordIds.length === 0) {
      return { count: 0, recordIds: [] };
    }
    const asked = new Set(recordIds).size;
    const { check, lockedRemove, plainRemove, remove } = compileDelete(object, recordIds);
    /** The removed rows' keys; more rows than ids, or a key twice, means the key isn't unique. */
    const removedOf = (plan: RowPlan, rows: readonly TextRow[]): DeletedRows => {
      const keys = new Set(rows.map((row) => readRow(plan, row).id));
      if (rows.length > asked || rows.length > keys.size) {
        throw keyNotUnique();
      }
      return {
        count: rows.length,
        recordIds: [...keys].filter((id): id is string => id !== null),
      };
    };
    const ways = [
      { query: lockedRemove, refused: isLockUnsupported },
      { query: remove, refused: isReturningUnsupported },
    ];
    const attempt = async (): Promise<DeletedRows> => {
      for (const { query, refused } of ways) {
        const outcome = { refused: false };
        try {
          return await write(async (scope) => {
            try {
              // Throwing inside the transaction rolls the delete back.
              return removedOf(query.plan, await scope.query(query));
            } catch (error) {
              outcome.refused = error instanceof Error && refused(error);
              throw error;
            }
          }, writeOptions);
        } catch (error) {
          if (!outcome.refused) {
            throw error;
          }
        }
      }
      return await write(async (scope) => {
        const removed = removedOf(check.plan, await scope.query(check));
        // More rows removed than read first means rows arrived since: roll the delete back.
        if ((await scope.execute(plainRemove)) > removed.count) {
          throw keyNotUnique();
        }
        return removed;
      }, writeOptions);
    };
    return await onceMoreAfterDeadlock(attempt);
  };

  const matchIds = async (
    object: ObjectBinding,
    recordIds: string[],
    select: string[],
  ): Promise<MatchedId[]> => {
    if (recordIds.length === 0) {
      return [];
    }
    const compiled = compileMatchIds(object, recordIds, select);
    const rows = await transaction((scope) => scope.query(compiled));
    return rows.flatMap((row) => {
      const requested = row[REQUESTED_ALIAS];
      if (requested === undefined || requested === null) {
        return [];
      }
      return [{ requested, row: readRow(compiled.plan, row) }];
    });
  };

  return {
    checkKey,
    close: async () => {
      await sql.end({ timeout: 2 });
    },
    count,
    delete: deleteRows,
    getMany,
    insert: async (object, values, writeOptions) => {
      const compiled = compileInsert(object, values);
      const keyed = keyColumnsOf(object) !== null;
      return await write(async (scope) => {
        const row = await firstRow(scope, compiled);
        if (!row) {
          throw notFoundError("The database did not return the inserted record.");
        }
        const inserted = readRow(compiled.plan, row);
        // Throwing inside the transaction rolls the insert back: a record nothing can address
        // (a view whose trigger returns a NULL key), or one whose id is too long to write to,
        // isn't created.
        if (keyed && inserted.id === null) {
          throw queryError(
            "The database returned the new record without its key, so it wasn't saved.",
          );
        }
        if (inserted.id !== null) {
          assertWritableRecordId(inserted.id);
        }
        return inserted;
      }, writeOptions);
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
    matchIds,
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
    delete: (object, recordIds, writeOptions) =>
      call((adapter) => adapter.delete(object, recordIds, writeOptions)),
    getMany: (object, recordIds, select) =>
      call((adapter) => adapter.getMany(object, recordIds, select)),
    insert: (object, values, writeOptions) =>
      call((adapter) => adapter.insert(object, values, writeOptions)),
    introspect: (schemas) => call((adapter) => adapter.introspect(schemas)),
    list: (query) => call((adapter) => adapter.list(query)),
    matchIds: (object, recordIds, select) =>
      call((adapter) => adapter.matchIds(object, recordIds, select)),
    test: async () => {
      try {
        return await call((adapter) => adapter.test());
      } catch (error) {
        return failedTest(error);
      }
    },
    update: (object, recordId, values) =>
      call((adapter) => adapter.update(object, recordId, values)),
    updateMany: (object, updates, writeOptions) =>
      call((adapter) => adapter.updateMany(object, updates, writeOptions)),
  };
};

/**
 * The adapter for the workspace's managed source: our own database through the shared managed
 * pool (trusted: no SSRF check), read-write. `admit` gates each transaction (the workspace's
 * share of the pool). `close` is a no-op; `closeManagedPool` ends the pool.
 */
export const createManagedAdapter = (admit?: Admit): DataSourceAdapter => ({
  ...createPostgresAdapter(getManagedPool(), {
    accessMode: "read_write",
    admit,
    statementTimeoutMs: MANAGED_STATEMENT_TIMEOUT_MS,
  }),
  close: async () => {
    // The managed pool is process-wide.
  },
});
