// Updates and deletes lock their rows first, in key order, so overlapping writes can't deadlock; a
// relation that can't lock rows (some views, foreign tables) is written in the order its statements
// meet the rows. Locked rows are updated by one statement per set of columns written, and inserts
// that name their ids are batched the same way, so a write costs a few round trips, not one per row;
// a relation that refuses a batch is written row by row. A key the database doesn't enforce is
// checked by the writes that would break it.
import type { JsonValue } from "@repo/contract/crm/value-schema";
import { canWriteRows } from "@repo/contract/data-source/data-source-schema";
import { canonicalJson } from "@repo/contract/layer/layers";
import { truncate } from "@repo/contract/text";

import {
  conflictError,
  DataSourceError,
  notFoundError,
  queryError,
  readOnlyError,
  staleError,
  validationError,
} from "./errors";
import { assertWritableRecordId } from "./record-id";
import type { ObjectBinding, SourceRow } from "./source";
import { keyColumnsOf } from "./binding";
import {
  compileDelete,
  compileGetMany,
  compileInsert,
  compileInsertBatch,
  compileLockRows,
  compileMatchIds,
  compilePlainDelete,
  compileUpdate,
  compileUpdateBatch,
  explicitIdOf,
  readRow,
  REQUESTED_ALIAS,
} from "./compile";
import type { RowPlan, TextRow } from "./compile";
import { hasErrorCode } from "./connect";
import type { Operations } from "./operation";
import { firstRow } from "./operation";
import type { TransactionScope } from "./transaction";

export interface RowUpdate {
  /** An undo's guard, checked against the row under its lock: a mismatch fails the call `stale`. */
  expect?: Readonly<Record<string, JsonValue>>;
  recordId: string;
  values: Record<string, JsonValue>;
}

export interface UpdatedRows {
  /** Read under a row lock where the relation allows one: exactly the values the updates replaced. */
  before: ReadonlyMap<string, SourceRow>;
  rows: SourceRow[];
}

export interface DeletedRows {
  count: number;
  recordIds: string[];
}

export interface PostgresWriter {
  /** When the key matches more rows than ids given (a key that isn't unique), nothing is deleted. */
  delete: (object: ObjectBinding, recordIds: string[]) => Promise<DeletedRows>;
  /** All or none: an explicit id that has a row, or that two rows name, fails it CONFLICT. */
  insert: (
    object: ObjectBinding,
    rows: readonly Record<string, JsonValue>[],
  ) => Promise<SourceRow[]>;
  /**
   * All or none: each update must match exactly one row. A relation that can't lock rows checks
   * `expect` as read, so a write meanwhile can slip past it.
   */
  updateMany: (object: ObjectBinding, updates: RowUpdate[]) => Promise<UpdatedRows>;
  /** One transaction: the updates as `updateMany` makes them, then the inserts as `insert` does. */
  importRows: (object: ObjectBinding, batch: ImportBatch) => Promise<ImportedRows>;
}

export interface ImportBatch {
  inserts: readonly Record<string, JsonValue>[];
  updates: readonly RowUpdate[];
}

export interface ImportedRows {
  inserted: SourceRow[];
  updated: UpdatedRows;
}

/** 0A000: a view's query can't take `FOR NO KEY UPDATE`; 42809: a foreign table that can't lock. */
const LOCK_UNSUPPORTED_CODES: ReadonlySet<string> = new Set(["0A000", "42809"]);

const isLockUnsupported = (error: Error) =>
  hasErrorCode(error) && LOCK_UNSUPPORTED_CODES.has(error.code);

/**
 * 0A000: a view whose `ON DELETE … DO INSTEAD` rule has no `RETURNING` refuses a `DELETE …
 * RETURNING`, and a relation may refuse a batched statement.
 */
const isUnsupported = (error: Error) => hasErrorCode(error) && error.code === "0A000";

/**
 * How a write reaches its rows, tried in this order, each a transaction of its own: a relation that
 * refuses one is written the next way. `batched` locks the rows, then writes them a statement per
 * set of columns; `locked` locks them, then writes a row per statement; `unlocked` writes a row per
 * statement, in record order.
 */
const WRITE_MODES = ["batched", "locked", "unlocked"] as const;
type WriteMode = (typeof WRITE_MODES)[number];

/** Set before a refusal is rethrown: the mode to try the write again in. */
interface StepDown {
  next: WriteMode | null;
}

const steppingDown = async <T>(
  stepDown: StepDown,
  next: WriteMode,
  isRefusal: (error: Error) => boolean,
  work: () => Promise<T>,
): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Error && isRefusal(error)) {
      stepDown.next = next;
    }
    throw error;
  }
};

/** A deadlock (40P01) rolled back whole and its peer went on, so one retry meets it no more. */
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

const keyNotUnique = (action: "Deleting" | "Updating") =>
  validationError(
    `${action} would change more rows than requested: this object's key isn't unique.`,
  );

const STALE_VALUE_CHARS = 80;

const assertExpected = (updates: readonly RowUpdate[], before: ReadonlyMap<string, SourceRow>) => {
  for (const { expect = {}, recordId } of updates) {
    const row = before.get(recordId);
    for (const [column, expected] of Object.entries(expect)) {
      const found = row?.values[column] ?? null;
      if (canonicalJson(found) !== canonicalJson(expected)) {
        throw staleError(
          `changed since: it holds ${truncate(JSON.stringify(found), STALE_VALUE_CHARS)} now.`,
          column,
        );
      }
    }
  }
};

interface Indexed<T> {
  index: number;
  item: T;
}

/**
 * A batch per round and set of columns written. An id's nth update is in the nth round, and rounds
 * run in order, so a row updated twice is updated in the order given.
 */
const updateBatchesOf = (updates: readonly RowUpdate[]) => {
  const rounds = new Map<string, number>();
  const batches = new Map<
    string,
    { columns: string[]; members: Indexed<RowUpdate>[]; round: number }
  >();
  for (const [index, item] of updates.entries()) {
    const round = rounds.get(item.recordId) ?? 0;
    rounds.set(item.recordId, round + 1);
    const columns = Object.keys(item.values).toSorted();
    const key = JSON.stringify([round, columns]);
    const batch = batches.get(key) ?? { columns, members: [], round };
    batch.members.push({ index, item });
    batches.set(key, batch);
  }
  return [...batches.values()].toSorted((a, b) => a.round - b.round);
};

/** Compiled up front, every way the write may be made, so a bad value fails before any is tried. */
const planUpdates = (object: ObjectBinding, updates: readonly RowUpdate[]) => {
  const everyColumn = object.columns.map((column) => column.column);
  const statements = updates.map((update) =>
    Object.keys(update.values).length === 0
      ? compileGetMany(object, [update.recordId], everyColumn)
      : compileUpdate(object, update.recordId, update.values),
  );
  const batches = updateBatchesOf(updates).map(({ columns, members }) => ({
    members,
    statement:
      columns.length === 0
        ? compileMatchIds(
            object,
            members.map(({ item }) => item.recordId),
            everyColumn,
          )
        : compileUpdateBatch(
            object,
            members.map(({ item }) => item),
          ),
  }));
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
  // Without a lock, sorted by record id, so two such writes meet the rows in the same order.
  const inOrder = updates.map((_, index) => index);
  const byRecord = inOrder.toSorted((a, b) => {
    const left = updates[a]?.recordId ?? "";
    const right = updates[b]?.recordId ?? "";
    if (left === right) {
      return a - b;
    }
    return left < right ? -1 : 1;
  });
  // A row created again under its id since isn't in the read's snapshot, though the UPDATE would
  // change it: missing ids are read once more, in a new snapshot.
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
  const writeBatches = async (scope: TransactionScope, stepDown: StepDown) => {
    const rows: SourceRow[] = [];
    for (const { members, statement } of batches) {
      const result = await steppingDown(stepDown, "locked", isUnsupported, () =>
        scope.query(statement),
      );
      const byRequested = new Map<string, SourceRow>();
      for (const text of result) {
        const requested = text[REQUESTED_ALIAS];
        if (requested !== undefined && requested !== null) {
          if (byRequested.has(requested)) {
            throw keyNotUnique("Updating");
          }
          byRequested.set(requested, readRow(statement.plan, text));
        }
      }
      for (const { index, item } of members) {
        const row = byRequested.get(item.recordId);
        if (!row) {
          throw notFoundError(`Record ${item.recordId} not found.`);
        }
        rows[index] = row;
      }
    }
    return rows;
  };
  const writeEach = async (scope: TransactionScope, lock: boolean) => {
    const rows: SourceRow[] = [];
    for (const index of lock ? inOrder : byRecord) {
      const compiled = statements[index];
      const result = compiled ? await scope.query(compiled) : [];
      const [row] = result;
      if (result.length > 1) {
        throw keyNotUnique("Updating");
      }
      if (!compiled || !row) {
        throw notFoundError(`Record ${updates[index]?.recordId ?? ""} not found.`);
      }
      rows[index] = readRow(compiled.plan, row);
    }
    return rows;
  };
  return async (
    scope: TransactionScope,
    mode: WriteMode,
    stepDown: StepDown,
  ): Promise<UpdatedRows> => {
    const before =
      mode === "unlocked"
        ? await readBefore(scope, false)
        : await steppingDown(stepDown, "unlocked", isLockUnsupported, () =>
            readBefore(scope, true),
          );
    assertExpected(updates, before);
    const rows =
      mode === "batched"
        ? await writeBatches(scope, stepDown)
        : await writeEach(scope, mode === "locked");
    return { before, rows };
  };
};

type InsertRow = Readonly<Record<string, JsonValue>>;

const unmatchedBatch = (stepDown: StepDown) => {
  stepDown.next = "locked";
  return queryError("The database returned new records under other ids than given.");
};

/**
 * Rows that name their ids are batched by the columns they write and matched back by id; the rest
 * are a statement each, since nothing promises a batch returns its rows in order. A batch whose ids
 * come back spelled otherwise (a trigger's, or the database's own) is written row by row instead.
 */
const planInsert = (object: ObjectBinding, rows: readonly InsertRow[]) => {
  const statements = rows.map((values) => compileInsert(object, values));
  const keyed = keyColumnsOf(object) !== null;
  const planned = rows.map((values) => ({
    id: keyed ? explicitIdOf(object, values) : null,
    values,
  }));
  const named = planned.flatMap(({ id }) => (id === null ? [] : [id]));
  const repeated = named.find((id, index) => named.indexOf(id) !== index);
  if (repeated !== undefined) {
    throw conflictError({ id: repeated, repeated: true });
  }
  const existing = named.length > 0 ? compileGetMany(object, named, []) : null;
  const grouped = new Map<string, Indexed<{ id: string; values: InsertRow }>[]>();
  const unnamed: number[] = [];
  for (const [index, { id, values }] of planned.entries()) {
    if (id === null) {
      unnamed.push(index);
    } else {
      const key = JSON.stringify(Object.keys(values).toSorted());
      const members = grouped.get(key) ?? [];
      members.push({ index, item: { id, values } });
      grouped.set(key, members);
    }
  }
  const batches = [...grouped.values()].map((members) => ({
    members,
    statement: compileInsertBatch(
      object,
      members.map(({ item }) => item.values),
    ),
  }));
  // Throwing rolls every insert back: a record nothing can address (a view's trigger returning a
  // NULL key, an id too long to write to) isn't created, and neither are the others.
  const insertedRow = (plan: RowPlan, text: TextRow) => {
    const row = readRow(plan, text);
    if (keyed && row.id === null) {
      throw queryError("The database returned the new record without its key, so it wasn't saved.");
    }
    if (row.id !== null) {
      assertWritableRecordId(row.id);
    }
    return row;
  };
  return async (scope: TransactionScope, mode: WriteMode, stepDown: StepDown) => {
    // An id that exists is a live record, which a create must not upsert (a view's trigger
    // might) or duplicate (a key the source doesn't enforce would let it).
    const [taken] = existing ? await scope.query(existing) : [];
    if (existing && taken) {
      const id = readRow(existing.plan, taken).id ?? named.join(", ");
      throw conflictError({ id, repeated: false });
    }
    const inserted: SourceRow[] = [];
    const batching = mode === "batched";
    for (const { members, statement } of batching ? batches : []) {
      const result = await steppingDown(stepDown, "locked", isUnsupported, () =>
        scope.query(statement),
      );
      const waiting = new Map(members.map(({ index, item }) => [item.id, index]));
      for (const text of result) {
        const row = insertedRow(statement.plan, text);
        const index = row.id === null ? undefined : waiting.get(row.id);
        if (row.id === null || index === undefined) {
          throw unmatchedBatch(stepDown);
        }
        waiting.delete(row.id);
        inserted[index] = row;
      }
      if (waiting.size > 0) {
        throw unmatchedBatch(stepDown);
      }
    }
    for (const index of batching ? unnamed : statements.keys()) {
      const statement = statements[index];
      const text = statement ? await firstRow(scope, statement) : undefined;
      if (!statement || !text) {
        throw notFoundError("The database did not return the inserted record.");
      }
      inserted[index] = insertedRow(statement.plan, text);
    }
    return inserted;
  };
};

export const createPostgresWriter = (operations: Operations): PostgresWriter => {
  const { options, run } = operations;
  const readWrite = canWriteRows(options.accessMode);

  const write = async <T>(work: (scope: TransactionScope) => Promise<T>): Promise<T> => {
    if (!readWrite) {
      throw readOnlyError();
    }
    return await run(work);
  };

  const steppedWrite = async <T>(
    work: (scope: TransactionScope, mode: WriteMode, stepDown: StepDown) => Promise<T>,
  ): Promise<T> => {
    const attempt = async (mode: WriteMode): Promise<T> => {
      const stepDown: StepDown = { next: null };
      try {
        return await write((scope) => work(scope, mode, stepDown));
      } catch (error) {
        const { next } = stepDown;
        if (next !== null && WRITE_MODES.indexOf(next) > WRITE_MODES.indexOf(mode)) {
          return await attempt(next);
        }
        throw error;
      }
    };
    return await onceMoreAfterDeadlock(async () => await attempt("batched"));
  };

  const updateMany: PostgresWriter["updateMany"] = async (object, updates) =>
    await steppedWrite(planUpdates(object, updates));

  // Where rows lock: locked first, in key order (as updates lock them), then exactly those deleted.
  // Otherwise rows lock as the DELETE meets them; a delete rule that can't return rows has its keys
  // read first, since the rule reports what it did (often 0 rows).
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
    const unlocked = async () => {
      const outcome = { refused: false };
      try {
        return await write(async (scope) => {
          try {
            return keysOf(remove.plan, await scope.query(remove));
          } catch (error) {
            outcome.refused = error instanceof Error && isUnsupported(error);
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
    await steppedWrite(planInsert(object, rows));

  const importRows: PostgresWriter["importRows"] = async (object, { inserts, updates }) => {
    const applyUpdates = planUpdates(object, updates);
    const applyInserts = planInsert(object, inserts);
    return await steppedWrite(async (scope, mode, stepDown) => {
      const updated = await applyUpdates(scope, mode, stepDown);
      return { inserted: await applyInserts(scope, mode, stepDown), updated };
    });
  };

  return { delete: deleteRows, importRows, insert, updateMany };
};
