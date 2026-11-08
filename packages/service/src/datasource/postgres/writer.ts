/**
 * The Postgres writer: record writes to a connected database.
 * Every write is one transaction (`transaction.ts`), all or none. Updates and deletes lock their
 * rows first, in key order, so overlapping writes can't deadlock on them; a relation that can't
 * lock rows (some views, foreign tables) is written in the order its statements meet the rows.
 * What the database enforces (unique keys, constraints) is the truth: a key it doesn't enforce
 * is checked by the writes that would break it (`keyNotUnique`, a create's explicit id).
 */
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { canWriteRows } from "@repo/contract/data-source/data-source-schema";
import { canonicalJson } from "@repo/contract/layer/layers";

import {
  conflictError,
  DataSourceError,
  notFoundError,
  queryError,
  readOnlyError,
  staleError,
  validationError,
} from "../errors";
import { assertWritableRecordId } from "../record-id";
import type { ObjectBinding, SourceRow } from "../source";
import { keyColumnsOf } from "./binding";
import {
  compileDelete,
  compileGetMany,
  compileInsert,
  compileLockRows,
  compilePlainDelete,
  compileUpdate,
  explicitIdOf,
  readRow,
} from "./compile";
import type { RowPlan, TextRow } from "./compile";
import { hasErrorCode } from "./connect";
import type { Operations } from "./operation";
import { firstRow } from "./operation";
import type { TransactionScope } from "./transaction";

/** One row's changes in `updateMany`. */
export interface RowUpdate {
  /**
   * What the row must hold, by column, for the update to apply (an undo's guard: the values the
   * change it undoes wrote). Compared as normalized JSON with the row read under its lock; any
   * other value fails the whole call `stale`, naming the column, and nothing is written.
   */
  expect?: Readonly<Record<string, JsonValue>>;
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
   * rows in key order, so a delete and an update of overlapping rows can't deadlock. When the key
   * matches more rows than ids were given (a designated key that isn't unique), nothing is
   * deleted and it throws.
   */
  delete: (object: ObjectBinding, recordIds: string[]) => Promise<DeletedRows>;
  /**
   * Inserts rows (each with the given columns only: defaults and identities apply) in one
   * transaction, all or none, and returns them in order. Rows naming every key column (an
   * explicit id) are first looked up: an id that already has a row, or that two rows name, fails
   * it CONFLICT, inserting nothing. A row that comes back without a usable id (a NULL key part,
   * or an id too long to write to) rolls every insert back and throws.
   */
  insert: (
    object: ObjectBinding,
    rows: readonly Record<string, JsonValue>[],
  ) => Promise<SourceRow[]>;
  /**
   * Updates several rows in one transaction, each by id; every update must match exactly one row
   * or nothing changes (an update with no values only checks its row is there). The rows are
   * locked first, in key order, so overlapping bulk updates can't deadlock. Returns the rows after
   * the updates, in the order given, and the updated rows as they were before them (every one of
   * them: a row created again under its id while the lock was awaited is read again). An update's
   * `expect` is checked against the row as read under its lock, before anything is written; a
   * relation that can't lock rows is checked as read, so a write meanwhile can slip past it.
   */
  updateMany: (object: ObjectBinding, updates: RowUpdate[]) => Promise<UpdatedRows>;
  /**
   * An import batch in one transaction, all or none: the updates as `updateMany` makes them (rows
   * locked first), then the inserts as `insert` makes them.
   */
  importRows: (object: ObjectBinding, batch: ImportBatch) => Promise<ImportedRows>;
}

/** What `importRows` writes: rows to insert, and updates of rows already there. */
export interface ImportBatch {
  inserts: readonly Record<string, JsonValue>[];
  updates: readonly RowUpdate[];
}

/** What `importRows` wrote: the inserted rows in order, and what `updateMany` answers. */
export interface ImportedRows {
  inserted: SourceRow[];
  updated: UpdatedRows;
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

/** Whether a write's lock read failed because the relation can't lock rows (`planUpdates`). */
interface LockOutcome {
  lockUnsupported: boolean;
}

const keyNotUnique = (action: "Deleting" | "Updating") =>
  validationError(
    `${action} would change more rows than requested: this object's key isn't unique.`,
  );

/** How a value a guard found shows in its refusal: as JSON, cut to a line. */
const STALE_VALUE_CHARS = 80;

/** `stale` for the first column of `updates` whose row holds other than it expects. */
const assertExpected = (updates: readonly RowUpdate[], before: ReadonlyMap<string, SourceRow>) => {
  for (const { expect = {}, recordId } of updates) {
    const row = before.get(recordId);
    for (const [column, expected] of Object.entries(expect)) {
      const found = row?.values[column] ?? null;
      if (canonicalJson(found) !== canonicalJson(expected)) {
        const shown = JSON.stringify(found);
        throw staleError(
          `changed since: it holds ${shown.length > STALE_VALUE_CHARS ? `${shown.slice(0, STALE_VALUE_CHARS)}…` : shown} now.`,
          column,
        );
      }
    }
  }
};

/**
 * Updates of rows by id, compiled up front (a bad value fails before anything is written), to
 * apply in a transaction with the rows locked first (`lock`). A lock the relation can't take
 * sets `outcome.lockUnsupported` and rethrows, for `lockedWrite` to try again without.
 */
const planUpdates = (object: ObjectBinding, updates: readonly RowUpdate[]) => {
  const everyColumn = object.columns.map((column) => column.column);
  const statements = updates.map((update) =>
    Object.keys(update.values).length === 0
      ? compileGetMany(object, [update.recordId], everyColumn)
      : compileUpdate(object, update.recordId, update.values),
  );
  const ids = [...new Set(updates.map((update) => update.recordId))];
  const written = [
    ...new Set(
      updates.flatMap((update) => [
        ...Object.keys(update.values),
        ...Object.keys(update.expect ?? {}),
      ]),
    ),
  ];
  const readOf = (lock: boolean, recordIds: readonly string[]) =>
    lock
      ? compileLockRows(object, recordIds, written, "FOR NO KEY UPDATE")
      : compileGetMany(object, recordIds, written);
  /**
   * The order the statements run in. With the rows locked up front (in key order), as given;
   * without, sorted by record id (and as given within a record), so two such writes meet the
   * rows in the same order.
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
  return async (
    scope: TransactionScope,
    lock: boolean,
    outcome: LockOutcome,
  ): Promise<UpdatedRows> => {
    let before = new Map<string, SourceRow>();
    try {
      before = await readBefore(scope, lock);
    } catch (error) {
      outcome.lockUnsupported = lock && error instanceof Error && isLockUnsupported(error);
      throw error;
    }
    assertExpected(updates, before);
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
  };
};

/**
 * Inserts of `rows`, compiled up front, to apply in a transaction: explicit ids are checked
 * first (one two rows name, or one that has a row, is a conflict).
 */
const planInsert = (object: ObjectBinding, rows: readonly Record<string, JsonValue>[]) => {
  const compiled = rows.map((values) => compileInsert(object, values));
  const keyed = keyColumnsOf(object) !== null;
  const named = rows.flatMap((values) => {
    const id = keyed ? explicitIdOf(object, values) : null;
    return id === null ? [] : [id];
  });
  const repeated = named.find((id, index) => named.indexOf(id) !== index);
  if (repeated !== undefined) {
    throw conflictError({ id: repeated, repeated: true });
  }
  const existing = named.length > 0 ? compileGetMany(object, named, []) : null;
  return async (scope: TransactionScope) => {
    // An id that exists is a live record, which a create must not upsert (a view's trigger
    // might) or duplicate (a key the source doesn't enforce would let it).
    const [taken] = existing ? await scope.query(existing) : [];
    if (existing && taken) {
      const id = readRow(existing.plan, taken).id ?? named.join(", ");
      throw conflictError({ id, repeated: false });
    }
    const inserted: SourceRow[] = [];
    for (const statement of compiled) {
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
      inserted.push(writtenRow);
    }
    return inserted;
  };
};

export const createPostgresWriter = (operations: Operations): PostgresWriter => {
  const { options, run } = operations;
  const readWrite = canWriteRows(options.accessMode);

  /** A write transaction: refused at once on a read-only source. */
  const write = async <T>(work: (scope: TransactionScope) => Promise<T>): Promise<T> => {
    if (!readWrite) {
      throw readOnlyError();
    }
    return await run({}, work);
  };

  /**
   * `work` in one write transaction, its rows locked first; for a relation that can't lock rows
   * (see `planUpdates`), again without the lock, in a new transaction. Run once more after a
   * deadlock.
   */
  const lockedWrite = async <T>(
    work: (scope: TransactionScope, lock: boolean, outcome: LockOutcome) => Promise<T>,
  ): Promise<T> => {
    const attempt = async (lock: boolean): Promise<T> => {
      const outcome: LockOutcome = { lockUnsupported: false };
      try {
        return await write((scope) => work(scope, lock, outcome));
      } catch (error) {
        if (outcome.lockUnsupported) {
          return await attempt(false);
        }
        throw error;
      }
    };
    return await onceMoreAfterDeadlock(async () => await attempt(true));
  };

  const updateMany: PostgresWriter["updateMany"] = async (object, updates) =>
    await lockedWrite(planUpdates(object, updates));

  /**
   * Deletes the rows and returns their keys, the first way the relation accepts, each in a
   * transaction of its own. Where rows lock: their rows locked first (`FOR UPDATE`, in key order,
   * so it never deadlocks with an update of the same rows, which locks them in that order too),
   * then exactly the locked rows deleted. For a view or foreign table that can't lock rows
   * (0A000, 42809), locking rows as the DELETE meets them; for one whose delete rule can't return
   * rows (0A000) either, its keys are read first and the plain delete runs after (its rule reports
   * what the rule did, often 0 rows, so the keys read first are the answer; a row a concurrent
   * delete removed in between may be among them). A deadlock (only a relation that can't lock
   * rows can meet one) is retried once.
   */
  const deleteRows: PostgresWriter["delete"] = async (object, recordIds) => {
    const asked = new Set(recordIds).size;
    const { check, lockRows, plainRemove, remove } = compileDelete(object, recordIds);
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
    /** Rows locked first; null when the relation can't lock rows. */
    const rowsFirst = async () => {
      const outcome = { unlockable: false };
      try {
        return await write(async (scope) => {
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
          // Throwing inside the transaction rolls the delete back.
          const removing = compilePlainDelete(object, locked.recordIds);
          if ((await scope.execute(removing)) > locked.count) {
            throw keyNotUnique("Deleting");
          }
          return locked;
        });
      } catch (error) {
        if (outcome.unlockable) {
          return null;
        }
        throw error;
      }
    };
    /** For a relation that can't lock rows: the DELETE returns its rows, or they are read first. */
    const unlocked = async () => {
      const outcome = { refused: false };
      try {
        return await write(async (scope) => {
          try {
            return keysOf(remove.plan, await scope.query(remove));
          } catch (error) {
            outcome.refused = error instanceof Error && isReturningUnsupported(error);
            throw error;
          }
        });
      } catch (error) {
        if (!outcome.refused) {
          throw error;
        }
      }
      return await write(async (scope) => {
        const removed = keysOf(check.plan, await scope.query(check));
        // More rows removed than read first means rows arrived since: roll the delete back.
        if ((await scope.execute(plainRemove)) > removed.count) {
          throw keyNotUnique("Deleting");
        }
        return removed;
      });
    };
    return await onceMoreAfterDeadlock(async () => (await rowsFirst()) ?? (await unlocked()));
  };

  const insert: PostgresWriter["insert"] = async (object, rows) =>
    await write(planInsert(object, rows));

  const importRows: PostgresWriter["importRows"] = async (object, { inserts, updates }) => {
    const applyUpdates = planUpdates(object, updates);
    const applyInserts = planInsert(object, inserts);
    return await lockedWrite(async (scope, lock, outcome) => {
      const updated = await applyUpdates(scope, lock, outcome);
      return { inserted: await applyInserts(scope), updated };
    });
  };

  return { delete: deleteRows, importRows, insert, updateMany };
};
