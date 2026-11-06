/**
 * The Postgres writer: record writes and proves, for connected databases and the workspace
 * database alike. Every write is one transaction (`transaction.ts`) that records its intent right
 * before its COMMIT (`RecordIntent`, required): the record service books it there (`crm/
 * bookkeeping.ts`), in the order of record writes, so writes of the same row are ordered as the
 * database applied them.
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
 * | `proveRecords` (either access mode)                | shared                             |
 * | `updateMany`, rows locked                          | none                               |
 * | `updateMany`, a relation that can't lock rows      | exclusive                          |
 *
 * An update that locks its rows needs no key: a delete locks the same rows. A delete waits for
 * its rows' locks before it takes the key, so creates and proves of the object never wait behind
 * a row it waits for; they hold the key only for their own statements (no create or prove waits
 * on a row lock). A create and a delete of one id, a prove and a delete of its records, and two
 * creates naming one id serialize on the key whether or not the source enforces the key as
 * unique. A prove takes the key on a read-only source too: another source may write the same
 * table (two sources on one database), and a prove must not pass a delete in flight there.
 */
import type { JsonValue } from "@repo/contract/crm/value-schema";

import {
  conflictError,
  DataSourceError,
  notFoundError,
  queryError,
  readOnlyError,
  validationError,
} from "../errors";
import { assertWritableRecordId } from "../record-id";
import type { MatchedId, ObjectBinding, SourceRow } from "../source";
import { keyColumnsOf, objectKeyOf } from "./binding";
import {
  compileDelete,
  compileGetMany,
  compileInsert,
  compileLockRows,
  compilePlainDelete,
  compileUpdate,
  explicitIdOf,
  insertsNewRowSql,
  readRow,
} from "./compile";
import type { RowPlan, TextRow } from "./compile";
import { hasErrorCode } from "./connect";
import type { Operations } from "./operation";
import { firstRow, matchIn } from "./operation";
import type { SqlQuery } from "./sql";
import type { ObjectKey, Opened, Opening, TransactionScope } from "./transaction";
import { takeObjectKey } from "./transaction";

/** A write's transaction, as `txid_status` knows it (see `outcome.ts`). */
export interface WriteContext {
  /** The server it runs on: `sys:<system identifier>`, or its endpoint. */
  identity: string;
  /** `txid_current()`, epoch-qualified, decimal. */
  xid: string;
}

/**
 * What a write records right before its COMMIT, with what it wrote and its transaction: runs once
 * every row it writes is locked and written and its deferred constraints are checked (a deferred
 * unique key makes an INSERT wait there for a DELETE of its key in flight). Its result is the
 * write's `recorded`; when it throws, the write rolls back and its error is rethrown as it was
 * thrown.
 */
export type RecordIntent<T, R> = (written: T, transaction: WriteContext) => Promise<R>;

/** A committed write: what it wrote, and what its `RecordIntent` returned. */
export interface Committed<T, R> {
  recorded: R;
  written: T;
}

/** One row `insert` wrote. */
export interface InsertedRow {
  /**
   * Whether the INSERT provably made a new row: the relation is a base table without rules, or
   * the values named an id no row had and the row came back under it. A view's trigger or a
   * rule may have turned it into an update of an existing row, or rewritten the key.
   */
  fresh: boolean;
  row: SourceRow;
}

/** One row's changes in `updateMany`. */
export interface RowUpdate {
  recordId: string;
  values: Record<string, JsonValue>;
}

/** What `updateMany` wrote. */
export interface UpdatedRows {
  /**
   * The updated rows as they were before the updates (canonical id → the written columns), read
   * in the same transaction under a row lock where the relation allows one, so they are exactly
   * the values the updates replaced.
   */
  before: ReadonlyMap<string, SourceRow>;
  /** The rows after the updates, in the order given. */
  rows: SourceRow[];
}

/** What `delete` removed. */
export interface DeletedRows {
  count: number;
  /** Canonical ids of the rows it removed. */
  recordIds: string[];
}

export interface PostgresWriter {
  /**
   * Deletes by record id; returns how many rows were deleted and their canonical ids. Locks the
   * rows in key order, so a delete and an update of overlapping rows can't deadlock, then takes
   * the object's key exclusively (a relation that can't lock rows takes it first). When the key
   * matches more rows than ids were given (a designated key that isn't unique), nothing is
   * deleted and it throws.
   */
  delete: <R>(
    object: ObjectBinding,
    recordIds: string[],
    record: RecordIntent<DeletedRows, R>,
  ) => Promise<Committed<DeletedRows, R>>;
  /**
   * Inserts rows (each with the given columns only: defaults and identities apply) in one
   * transaction, all or none, and returns them in order, under the object's key: shared, or
   * exclusive when a row names its id. Rows naming every key column (an explicit id) are first
   * looked up: an id that already has a row, or that two rows name, fails it CONFLICT, inserting
   * nothing. A row that comes back without a usable id (a NULL key part, or an id too long to
   * write to) rolls every insert back and throws.
   */
  insert: <R>(
    object: ObjectBinding,
    rows: readonly Record<string, JsonValue>[],
    record: RecordIntent<InsertedRow[], R>,
  ) => Promise<Committed<InsertedRow[], R>>;
  /**
   * The rows these ids name (their key only), as `matchIds` finds them (canonical ids in one
   * batch, the rest matched the way the database compares the key), in one `READ ONLY`
   * transaction holding the object's key shared, whatever the source's access mode: what a write
   * without a source part proves its records with. When any was found, `atProof` runs before the
   * transaction ends (the write takes its place in the order of record writes there), so a delete
   * of those records either committed before the lookup or waits for it. Once `atProof` returned
   * the prove stands, however its COMMIT ends; when it throws, its error is rethrown as it was
   * thrown.
   */
  proveRecords: (
    object: ObjectBinding,
    recordIds: string[],
    atProof: () => Promise<void>,
  ) => Promise<MatchedId[]>;
  /**
   * Updates several rows in one transaction, each by id; every update must match exactly one row
   * or nothing changes (an update with no values only checks its row is there). The rows are
   * locked first, in key order, so overlapping bulk updates can't deadlock, and ordered against
   * deletes by those locks. A relation that can't lock rows takes the object's key exclusively
   * instead, so its writes serialize. Returns the rows after the updates, in the order given, and
   * the updated rows as they were before them (every one of them: a row created again under its
   * id while the lock was awaited is read again).
   */
  updateMany: <R>(
    object: ObjectBinding,
    updates: RowUpdate[],
    record: RecordIntent<UpdatedRows, R>,
  ) => Promise<Committed<UpdatedRows, R>>;
}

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

/** A hook's failure (`RecordIntent`, `atProof`), kept so the call rethrows it as it was thrown. */
interface HookOutcome {
  failure: { error: unknown } | null;
}

/** Runs a hook inside a transaction, keeping its failure for the caller (see `HookOutcome`). */
const runHook = async <R>(hook: HookOutcome, run: () => Promise<R>) => {
  try {
    return await run();
  } catch (error) {
    hook.failure = { error };
    throw error;
  }
};

const keyNotUnique = (action: "Deleting" | "Updating") =>
  validationError(
    `${action} would change more rows than requested: this object's key isn't unique.`,
  );

/** The object's key in `mode` (see the module comment). */
const keyOf = (object: ObjectBinding, mode: ObjectKey["mode"]): ObjectKey => ({
  key: objectKeyOf(object),
  mode,
});

export const createPostgresWriter = (operations: Operations): PostgresWriter => {
  const { options, run } = operations;
  const readWrite = options.accessMode === "read_write";

  /**
   * A write transaction: `work`, then the write's `RecordIntent`, whose failure rolls the write
   * back and is rethrown as it was thrown, not as a database error. Deferred constraints are
   * checked before it (`SET CONSTRAINTS ALL IMMEDIATE`): a deferred unique key's check is what
   * makes an INSERT wait for a DELETE of its key in flight, so the intent is recorded only once
   * the write is ordered after every write it conflicts with.
   */
  const write = async <T, R>(
    opening: Omit<Opening, "write">,
    work: (scope: TransactionScope, opened: Opened) => Promise<T>,
    record: RecordIntent<T, R>,
  ): Promise<Committed<T, R>> => {
    if (!readWrite) {
      throw readOnlyError();
    }
    const hook: HookOutcome = { failure: null };
    try {
      return await run({ ...opening, write: true }, async (scope, opened) => {
        const written = await work(scope, opened);
        const { transaction } = opened;
        if (!transaction) {
          throw queryError("The database didn't report the write's transaction id.");
        }
        await scope.execute(CHECK_DEFERRED);
        const recorded = await runHook(hook, () => record(written, transaction));
        return { recorded, written };
      });
    } catch (error) {
      throw hook.failure ? hook.failure.error : error;
    }
  };

  const updateMany = async <R>(
    object: ObjectBinding,
    updates: RowUpdate[],
    record: RecordIntent<UpdatedRows, R>,
  ): Promise<Committed<UpdatedRows, R>> => {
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
      const before = new Map<string, SourceRow>();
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
      const missing = ids.length > 0 ? await readInto(ids) : [];
      const [gone] = missing.length > 0 ? await readInto(missing) : [];
      if (gone !== undefined) {
        throw notFoundError(`Record ${gone} not found.`);
      }
      return before;
    };
    const attempt = async (lock: boolean): Promise<Committed<UpdatedRows, R>> => {
      const outcome = { lockUnsupported: false };
      try {
        // Rows that lock order this update against deletes; a relation that can't lock rows
        // takes the object's key exclusively instead, so its writes serialize.
        const opening = { objectKey: lock ? null : keyOf(object, "exclusive") };
        return await write(
          opening,
          async (scope) => {
            let before = new Map<string, SourceRow>();
            try {
              before = await readBefore(scope, lock);
            } catch (error) {
              outcome.lockUnsupported = lock && error instanceof Error && isLockUnsupported(error);
              throw error;
            }
            const rows: SourceRow[] = [];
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
          record,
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
  const deleteRows = async <R>(
    object: ObjectBinding,
    recordIds: string[],
    record: RecordIntent<DeletedRows, R>,
  ): Promise<Committed<DeletedRows, R>> => {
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
    const rowsFirst = async () => {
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
            await scope.query(takeObjectKey(objectKey));
            // Throwing inside the transaction rolls the delete back.
            const removing = compilePlainDelete(object, locked.recordIds);
            if ((await scope.execute(removing)) > locked.count) {
              throw keyNotUnique("Deleting");
            }
            return locked;
          },
          record,
        );
      } catch (error) {
        if (outcome.unlockable) {
          return null;
        }
        throw error;
      }
    };
    /** The key first, for a relation that can't lock rows. */
    const keyFirst = async () => {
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
          record,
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
        record,
      );
    };
    return await onceMoreAfterDeadlock(async () => (await rowsFirst()) ?? (await keyFirst()));
  };

  const proveRecords: PostgresWriter["proveRecords"] = async (object, recordIds, atProof) => {
    const wanted = new Set(recordIds);
    const unique = [...wanted];
    if (unique.length === 0) {
      return [];
    }
    const canonical = compileGetMany(object, unique, []);
    const hook: HookOutcome = { failure: null };
    try {
      return await run(
        { objectKey: keyOf(object, "shared") },
        async (scope) => {
          const found = new Map<string, SourceRow>();
          for (const text of await scope.query(canonical)) {
            const row = readRow(canonical.plan, text);
            if (row.id !== null && wanted.has(row.id)) {
              found.set(row.id, row);
            }
          }
          const matched: MatchedId[] = [...found].map(([requested, row]) => ({ requested, row }));
          const unmatched = unique.filter((id) => !found.has(id));
          if (unmatched.length > 0) {
            matched.push(...(await matchIn(scope, object, unmatched, [])));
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

  const insert = async <R>(
    object: ObjectBinding,
    rows: readonly Record<string, JsonValue>[],
    record: RecordIntent<InsertedRow[], R>,
  ): Promise<Committed<InsertedRow[], R>> => {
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
          const writtenRow = readRow(statement.plan, row);
          // Throwing inside the transaction rolls every insert back: a record nothing can address
          // (a view whose trigger returns a NULL key), or one whose id is too long to write to,
          // isn't created, and neither are the others.
          if (keyed && writtenRow.id === null) {
            throw queryError(
              "The database returned the new record without its key, so it wasn't saved.",
            );
          }
          if (writtenRow.id !== null) {
            assertWritableRecordId(writtenRow.id);
          }
          const explicitId = explicitIds[index] ?? null;
          inserted.push({
            fresh:
              opened.row.inserts_new === "true" ||
              (explicitId !== null && writtenRow.id === explicitId),
            row: writtenRow,
          });
        }
        return inserted;
      },
      record,
    );
  };

  return { delete: deleteRows, insert, proveRecords, updateMany };
};
