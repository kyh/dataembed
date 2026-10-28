/**
 * The Postgres `DataSourceAdapter`, used for connected databases and for the managed source
 * alike. Every call is one transaction (see transaction.ts) running statements from compile.ts;
 * rows come back as text and are normalized by normalize.ts.
 *
 * On a read-write source, record writes and proves take the object's advisory key (`objectKeyOf`),
 * which orders what row locks can't; all but a delete in their transaction's first statement:
 *
 * | operation                                          | object key                         |
 * | -------------------------------------------------- | ---------------------------------- |
 * | `delete`, rows locked                              | exclusive, once its rows are locked |
 * | `delete`, a relation that can't lock rows          | exclusive                          |
 * | `insert` of generated ids only                     | shared                             |
 * | `insert` naming an id                              | exclusive                          |
 * | `proveRecords`                                     | shared                             |
 * | `updateMany`, rows locked                          | none                               |
 * | `updateMany`, a relation that can't lock rows      | exclusive                          |
 *
 * An update that locks its rows needs no key: a delete locks the same rows. A delete waits for
 * its rows' locks before it takes the key, so creates and proves of the object never wait behind
 * a row it waits for; they hold the key only for their own statements (no create or prove waits
 * on a row lock). A create and a delete of one id, a prove and a delete of its records, and two
 * creates naming one id serialize on the key whether or not the source enforces the key as
 * unique. A read-only source takes no key (the CRM can't delete from it, so a prove has nothing
 * to order against).
 */
import type { JsonValue } from "@repo/contract/crm/value-schema";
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
  InsertedRow,
  KeyCheck,
  ListQuery,
  MatchedId,
  ObjectBinding,
  RowUpdate,
  UpdatedRows,
  WriteOptions,
} from "../adapter";
import {
  conflictError,
  DataSourceError,
  notFoundError,
  queryError,
  readOnlyError,
  validationError,
} from "../errors";
import type { ExternalPoolOptions, SideTarget } from "../pool-cache";
import {
  endpointOf,
  evictExternalPool,
  getExternalPool,
  managedTarget,
  withSideConnection,
} from "../pool-cache";
import { assertWritableRecordId } from "../record-id";
import { keyColumnsOf, objectKeyOf } from "./binding";
import {
  compileCappedCount,
  compileDelete,
  compileGetMany,
  compileInsert,
  compileKeyCheck,
  compileList,
  compileLockRows,
  compileMatchIds,
  compilePlainDelete,
  compileRowEstimate,
  compileUpdate,
  explicitIdOf,
  insertsNewRowSql,
  nextCursorOf,
  readRow,
  REQUESTED_ALIAS,
} from "./compile";
import type { RowPlan, TextRow } from "./compile";
import { classifyConnectionError, hasErrorCode } from "./connect";
import { introspectSchemas } from "./introspect";
import { commitStatus } from "./outcome";
import type { SqlQuery } from "./sql";
import type {
  ObjectKey,
  Opened,
  Opening,
  TransactionOptions,
  TransactionScope,
  TransactionTarget,
} from "./transaction";
import { runTransaction, takeObjectKey, WRITE_FUNCTIONS } from "./transaction";

/** Statement timeout for the managed source (our own database). */
const MANAGED_STATEMENT_TIMEOUT_MS = 15_000;

/** Runs one transaction of the adapter's when it may (e.g. once a share of the pool is free). */
export type Admit = <T>(transaction: () => Promise<T>) => Promise<T>;

interface PostgresAdapterOptions {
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
  coalesce((SELECT (rolsuper OR rolbypassrls)::text FROM pg_catalog.pg_roles WHERE rolname = current_user), 'false') AS "overprivileged",
  ${WRITE_FUNCTIONS.map((fn, index) => `coalesce(has_function_privilege(to_regprocedure('pg_catalog.${fn}'), 'EXECUTE'), false)::text AS "fn${index}"`).join(",\n  ")}`,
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

/** A hook's failure (`beforeCommit`, `atProof`), kept so the call rethrows it as it was thrown. */
interface HookOutcome {
  failure: { error: unknown } | null;
}

/** Runs a hook inside a transaction, keeping its failure for the caller (see `HookOutcome`). */
const runHook = async (hook: HookOutcome, run: () => Promise<void>) => {
  try {
    await run();
  } catch (error) {
    hook.failure = { error };
    throw error;
  }
};

const keyNotUnique = (action: "Deleting" | "Updating") =>
  validationError(
    `${action} would change more rows than requested: this object's key isn't unique.`,
  );

/** Each id next to the row it names (see `compileMatchIds`), in `scope`. */
const matchIn = async (
  scope: TransactionScope,
  object: ObjectBinding,
  recordIds: string[],
  select: string[],
): Promise<MatchedId[]> => {
  const compiled = compileMatchIds(object, recordIds, select);
  const rows = await scope.query(compiled);
  return rows.flatMap((row) => {
    const requested = row[REQUESTED_ALIAS];
    if (requested === undefined || requested === null) {
      return [];
    }
    return [{ requested, row: readRow(compiled.plan, row) }];
  });
};

/** `checkCommits` on a dedicated connection to `side`'s server. */
const checkCommitsOn =
  (side: SideTarget): DataSourceAdapter["checkCommits"] =>
  (work) =>
    withSideConnection(side, (sql) => work((xid) => commitStatus(sql, xid, endpointOf(side))));

/** Builds an adapter over a pool the caller owns and ends. */
const createPostgresAdapter = (
  target: TransactionTarget,
  options: PostgresAdapterOptions,
): Omit<DataSourceAdapter, "close"> => {
  const admit: Admit = options.admit ?? ((run) => run());
  const readWrite = options.accessMode === "read_write";
  const transaction = <T>(
    opening: Opening,
    work: (scope: TransactionScope, opened: Opened) => Promise<T>,
    transactionOptions: TransactionOptions = options,
  ) => admit(() => runTransaction(target, transactionOptions, opening, work));
  /** The object's key in `mode`: on a read-write source only (see the module comment). */
  const keyOf = (object: ObjectBinding, mode: ObjectKey["mode"]): ObjectKey | null =>
    readWrite ? { key: objectKeyOf(object), mode } : null;

  /**
   * A write transaction: `work`, then the write's `beforeCommit` (see `WriteOptions`), whose
   * failure rolls the write back and is rethrown as it was thrown, not as a database error.
   * Deferred constraints are checked before the hook (`SET CONSTRAINTS ALL IMMEDIATE`): a
   * deferred unique key's check is what makes an INSERT wait for a DELETE of its key in flight,
   * so the hook runs only once the write is ordered after every write it conflicts with.
   */
  const write = async <T>(
    opening: Omit<Opening, "write">,
    work: (scope: TransactionScope, opened: Opened) => Promise<T>,
    { beforeCommit }: WriteOptions<T> = {},
  ) => {
    if (!readWrite) {
      throw readOnlyError();
    }
    const hook: HookOutcome = { failure: null };
    try {
      return await transaction({ ...opening, write: true }, async (scope, opened) => {
        const value = await work(scope, opened);
        if (beforeCommit && opened.transaction) {
          const written = opened.transaction;
          await scope.execute(CHECK_DEFERRED);
          await runHook(hook, () => beforeCommit(value, written));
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
    const rows = await transaction({}, (scope) => scope.query(compiled));
    return rows.map((row) => readRow(compiled.plan, row));
  };

  const count = async (
    query: Pick<ListQuery, "filter" | "object" | "search" | "timeZone">,
    cap: number,
  ): Promise<CountResult> => {
    const capped = compileCappedCount(withTimeZone(query), cap);
    const unfiltered = (query.filter?.conditions.length ?? 0) === 0 && !query.search?.text.trim();
    return await transaction({}, async (scope) => {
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
    const row = await transaction({}, (scope) => firstRow(scope, compiled), {
      accessMode: "read_only",
      statementTimeoutMs: options.statementTimeoutMs,
    });
    return { duplicates: Number(row?.duplicates ?? 0), nulls: Number(row?.nulls ?? 0) };
  };

  const updateMany = async (
    object: ObjectBinding,
    updates: RowUpdate[],
    writeOptions: WriteOptions<UpdatedRows> = {},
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
        ? compileLockRows(object, recordIds, written, "FOR NO KEY UPDATE")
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
     * change it: missing ids are read once more, in a new snapshot. Still missing, NOT_FOUND. Two
     * rows under one id (a key the source doesn't enforce) refuse the update.
     */
    const readBefore = async (scope: TransactionScope, lock: boolean) => {
      const before = new Map<string, AdapterRow>();
      const readInto = async (recordIds: readonly string[]) => {
        const read = readOf(lock, recordIds);
        for (const text of await scope.query(read)) {
          const row = readRow(read.plan, text);
          if (row.id && before.has(row.id)) {
            throw keyNotUnique("Updating");
          }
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
        // Rows that lock order this update against deletes; a relation that can't lock rows
        // takes the object's key exclusively instead, so its writes serialize.
        const opening = { objectKey: lock ? null : keyOf(object, "exclusive") };
        return await write(
          opening,
          async (scope) => {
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
              if (result.length > 1) {
                throw keyNotUnique("Updating");
              }
              if (!compiled || !row) {
                throw notFoundError(`Record ${updates[index]?.recordId ?? ""} not found.`);
              }
              rows[index] = readRow(compiled.plan, row);
            }
            return { before, rows };
          },
          writeOptions,
        );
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
   * Deletes the rows and returns their keys, the first way the relation accepts, each in a
   * transaction of its own. Where rows lock: their rows locked first (`FOR UPDATE`, in key order,
   * so it never deadlocks with an update of the same rows, which locks them in that order too),
   * then the object's key exclusively (no create or prove of the object waits while it waits for
   * a row), then exactly the locked rows deleted. For a view or foreign table that can't lock rows
   * (0A000, 42809), holding the key from the first statement, locking rows as the DELETE meets
   * them; for one whose delete rule can't return rows (0A000) either, its keys are read first and
   * the plain delete runs after (its rule reports what the rule did, often 0 rows, so the keys
   * read first are the answer; a row a concurrent delete removed in between may be among them).
   * A deadlock (only a relation that can't lock rows can meet one) is retried once.
   */
  const deleteRows = async (
    object: ObjectBinding,
    recordIds: string[],
    writeOptions: WriteOptions<DeletedRows> = {},
  ): Promise<DeletedRows> => {
    if (recordIds.length === 0) {
      return { count: 0, recordIds: [] };
    }
    const asked = new Set(recordIds).size;
    const { check, lockRows, plainRemove, remove } = compileDelete(object, recordIds);
    const objectKey = keyOf(object, "exclusive");
    /** The rows' keys; more rows than ids, or a key twice, means the key isn't unique. */
    const keysOf = (plan: RowPlan, rows: readonly TextRow[]): DeletedRows => {
      const keys = new Set(rows.map((row) => readRow(plan, row).id));
      if (rows.length > asked || rows.length > keys.size) {
        throw keyNotUnique("Deleting");
      }
      return {
        count: rows.length,
        recordIds: [...keys].filter((id): id is string => id !== null),
      };
    };
    /** Rows locked first, then the key; null when the relation can't lock rows. */
    const rowsFirst = async (): Promise<DeletedRows | null> => {
      const outcome = { unlockable: false };
      try {
        return await write(
          {},
          async (scope) => {
            let locked: DeletedRows;
            try {
              locked = keysOf(lockRows.plan, await scope.query(lockRows));
            } catch (error) {
              outcome.unlockable = error instanceof Error && isLockUnsupported(error);
              throw error;
            }
            if (locked.count === 0) {
              return locked;
            }
            if (objectKey) {
              await scope.query(takeObjectKey(objectKey));
            }
            // Throwing inside the transaction rolls the delete back.
            const removing = compilePlainDelete(object, locked.recordIds);
            if ((await scope.execute(removing)) > locked.count) {
              throw keyNotUnique("Deleting");
            }
            return locked;
          },
          writeOptions,
        );
      } catch (error) {
        if (outcome.unlockable) {
          return null;
        }
        throw error;
      }
    };
    /** The key first, for a relation that can't lock rows. */
    const keyFirst = async (): Promise<DeletedRows> => {
      const opening = { objectKey };
      const outcome = { refused: false };
      try {
        return await write(
          opening,
          async (scope) => {
            try {
              return keysOf(remove.plan, await scope.query(remove));
            } catch (error) {
              outcome.refused = error instanceof Error && isReturningUnsupported(error);
              throw error;
            }
          },
          writeOptions,
        );
      } catch (error) {
        if (!outcome.refused) {
          throw error;
        }
      }
      return await write(
        opening,
        async (scope) => {
          const removed = keysOf(check.plan, await scope.query(check));
          // More rows removed than read first means rows arrived since: roll the delete back.
          if ((await scope.execute(plainRemove)) > removed.count) {
            throw keyNotUnique("Deleting");
          }
          return removed;
        },
        writeOptions,
      );
    };
    return await onceMoreAfterDeadlock(async () => (await rowsFirst()) ?? (await keyFirst()));
  };

  const matchIds = async (
    object: ObjectBinding,
    recordIds: string[],
    select: string[],
  ): Promise<MatchedId[]> => {
    if (recordIds.length === 0) {
      return [];
    }
    return await transaction({}, (scope) => matchIn(scope, object, recordIds, select));
  };

  const proveRecords = async (
    object: ObjectBinding,
    recordIds: string[],
    select: string[],
    atProof: () => Promise<void>,
  ): Promise<MatchedId[]> => {
    const wanted = new Set(recordIds);
    const unique = [...wanted];
    if (unique.length === 0) {
      return [];
    }
    const canonical = compileGetMany(object, unique, select);
    const hook: HookOutcome = { failure: null };
    try {
      return await transaction(
        { objectKey: keyOf(object, "shared") },
        async (scope) => {
          const found = new Map<string, AdapterRow>();
          for (const text of await scope.query(canonical)) {
            const row = readRow(canonical.plan, text);
            if (row.id !== null && wanted.has(row.id)) {
              found.set(row.id, row);
            }
          }
          const matched: MatchedId[] = [...found].map(([requested, row]) => ({ requested, row }));
          const unmatched = unique.filter((id) => !found.has(id));
          if (unmatched.length > 0) {
            matched.push(...(await matchIn(scope, object, unmatched, select)));
          }
          if (matched.length > 0) {
            await runHook(hook, atProof);
          }
          return matched;
        },
        { accessMode: "read_only", statementTimeoutMs: options.statementTimeoutMs },
      );
    } catch (error) {
      throw hook.failure ? hook.failure.error : error;
    }
  };

  const insert = async (
    object: ObjectBinding,
    rows: readonly Record<string, JsonValue>[],
    writeOptions?: WriteOptions<InsertedRow[]>,
  ): Promise<InsertedRow[]> => {
    const compiled = rows.map((values) => compileInsert(object, values));
    const keyed = keyColumnsOf(object) !== null;
    const explicitIds = rows.map((values) => (keyed ? explicitIdOf(object, values) : null));
    const named = explicitIds.filter((id) => id !== null);
    const repeated = named.find((id, index) => named.indexOf(id) !== index);
    if (repeated !== undefined) {
      throw conflictError({ id: repeated, repeated: true });
    }
    const existing = named.length > 0 ? compileGetMany(object, named, []) : null;
    return await write(
      {
        columns: { inserts_new: insertsNewRowSql(object) },
        // An explicit id holds the key exclusively, so two creates naming one id serialize and
        // the second's check below finds the first's row.
        objectKey: keyOf(object, named.length === 0 ? "shared" : "exclusive"),
      },
      async (scope, opened) => {
        // Under the object's key no delete of these ids, and no other create naming them, runs
        // meanwhile: an id that exists now is a live record, which a create must not upsert (a
        // view's trigger might) or duplicate (a key the source doesn't enforce would let it).
        const [taken] = existing ? await scope.query(existing) : [];
        if (existing && taken) {
          const id = readRow(existing.plan, taken).id ?? named.join(", ");
          throw conflictError({ id, repeated: false });
        }
        const inserted: InsertedRow[] = [];
        for (const [index, statement] of compiled.entries()) {
          const row = await firstRow(scope, statement);
          if (!row) {
            throw notFoundError("The database did not return the inserted record.");
          }
          const written = readRow(statement.plan, row);
          // Throwing inside the transaction rolls every insert back: a record nothing can address
          // (a view whose trigger returns a NULL key), or one whose id is too long to write to,
          // isn't created, and neither are the others.
          if (keyed && written.id === null) {
            throw queryError(
              "The database returned the new record without its key, so it wasn't saved.",
            );
          }
          if (written.id !== null) {
            assertWritableRecordId(written.id);
          }
          const explicitId = explicitIds[index] ?? null;
          inserted.push({
            fresh:
              opened.row.inserts_new === "true" ||
              (explicitId !== null && written.id === explicitId),
            row: written,
          });
        }
        return inserted;
      },
      writeOptions,
    );
  };

  return {
    checkCommits: checkCommitsOn(target.side),
    checkKey,
    count,
    delete: deleteRows,
    getMany,
    insert,
    introspect: (schemas) => transaction({}, (scope) => introspectSchemas(scope, schemas)),
    list: async (query) => {
      const compiled = compileList(withTimeZone(query));
      const rows = await transaction({}, (scope) => scope.query(compiled));
      return {
        nextCursor: nextCursorOf(compiled, rows),
        rows: rows.slice(0, compiled.limit).map((row) => readRow(compiled.plan, row)),
      };
    },
    matchIds,
    proveRecords,
    test: async (): Promise<TestConnectionResult> => {
      try {
        const facts = await transaction({}, (scope) => firstRow(scope, TEST_QUERY));
        return {
          missingWriteFunctions: WRITE_FUNCTIONS.filter(
            (_, index) => facts?.[`fn${index}`] !== "true",
          ),
          ok: true,
          overprivileged: facts?.overprivileged === "true",
          readOnly: facts?.read_only === "true",
          serverVersion: Number(facts?.version ?? 0),
        };
      } catch (error) {
        return failedTest(error);
      }
    },
    updateMany,
  };
};

/**
 * An adapter for a customer database. Cheap to create per request: the pool behind it is resolved
 * lazily (DNS, SSRF check, pinning) and shared through the pool cache by `connection.cacheKey`.
 * A connection failure, or any failed `test`, evicts that pool so the next call starts fresh.
 * `close()` also evicts it — call it when the source is deleted or its credentials change, not
 * after each request.
 */
export const createExternalAdapter = (
  connection: ExternalConnection,
  options: ExternalPoolOptions = {},
): DataSourceAdapter => {
  const adapterOptions: PostgresAdapterOptions = {
    accessMode: connection.accessMode,
    statementTimeoutMs: connection.statementTimeoutMs,
  };
  const side: SideTarget = { connection, kind: "external", options };
  const adapterOn = async () =>
    createPostgresAdapter(
      { side, sql: await getExternalPool(connection, options), user: connection.username },
      adapterOptions,
    );
  const call = async <T>(operation: (adapter: Omit<DataSourceAdapter, "close">) => Promise<T>) => {
    try {
      return await operation(await adapterOn());
    } catch (error) {
      if (error instanceof DataSourceError && error.code === "connection") {
        // The pool is forgotten at once; the transactions in it drain to their own end.
        void evictExternalPool(connection.cacheKey);
      }
      throw error;
    }
  };
  return {
    checkCommits: checkCommitsOn(side),
    checkKey: (object, columns) => call((adapter) => adapter.checkKey(object, columns)),
    close: () => evictExternalPool(connection.cacheKey),
    count: (query, cap) => call((adapter) => adapter.count(query, cap)),
    delete: (object, recordIds, writeOptions) =>
      call((adapter) => adapter.delete(object, recordIds, writeOptions)),
    getMany: (object, recordIds, select) =>
      call((adapter) => adapter.getMany(object, recordIds, select)),
    insert: (object, rows, writeOptions) =>
      call((adapter) => adapter.insert(object, rows, writeOptions)),
    introspect: (schemas) => call((adapter) => adapter.introspect(schemas)),
    list: (query) => call((adapter) => adapter.list(query)),
    matchIds: (object, recordIds, select) =>
      call((adapter) => adapter.matchIds(object, recordIds, select)),
    proveRecords: (object, recordIds, select, atProof) =>
      call((adapter) => adapter.proveRecords(object, recordIds, select, atProof)),
    // The adapter's test reports a failure instead of throwing it: any failure evicts the pool
    // (one pinned to an address the host moved from fails every test until it is replaced).
    test: async () => {
      const result = await adapterOn().then((adapter) => adapter.test(), failedTest);
      if (!result.ok) {
        void evictExternalPool(connection.cacheKey);
      }
      return result;
    },
    updateMany: (object, updates, writeOptions) =>
      call((adapter) => adapter.updateMany(object, updates, writeOptions)),
  };
};

/**
 * The adapter for the workspace's managed source: our own database through the shared managed
 * pool (trusted: no SSRF check), read-write. `admit` gates each transaction (the workspace's
 * share of the pool). `close` is a no-op; `closeManagedPool` ends the pool.
 */
export const createManagedAdapter = (admit: Admit): DataSourceAdapter => ({
  ...createPostgresAdapter(managedTarget(), {
    accessMode: "read_write",
    admit,
    statementTimeoutMs: MANAGED_STATEMENT_TIMEOUT_MS,
  }),
  close: async () => {
    // The managed pool is process-wide.
  },
});
