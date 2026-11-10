// Updates and deletes lock their rows first, in key order, so overlapping writes can't deadlock; a
// relation that can't lock rows (some views, foreign tables) is written in the order its statements
// meet the rows. Locked rows are updated, and inserts that name their ids made, a statement per run
// of consecutive rows that write the same columns, so a write costs a few round trips, not one per
// row, and meets its rows in the order given; a relation that refuses a batch is written row by
// row. A key the database doesn't enforce is checked by the writes that would break it.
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
import type { PlannedQuery, RowPlan, TextRow } from "./compile";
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
 * RETURNING`.
 */
const isUnsupported = (error: Error) => hasErrorCode(error) && error.code === "0A000";

/**
 * What a batch can meet that its rows written one by one, in the order given, would not: 0A000, a
 * relation that refuses the statement; 27000, a row trigger that changed a row the batch then
 * updates; 23505 and 23P01, a unique or exclusion check made as each row is written, in an order
 * the database picks.
 */
const BATCH_REFUSED_CODES: ReadonlySet<string> = new Set(["0A000", "23505", "23P01", "27000"]);

const isBatchRefused = (error: Error) => hasErrorCode(error) && BATCH_REFUSED_CODES.has(error.code);

/**
 * How a write reaches its rows, tried in this order, each a transaction of its own: a relation that
 * refuses one is written the next way. `batched` locks the rows, then writes each run of them a
 * statement; `locked` locks them, then writes a row per statement; `unlocked` writes a row per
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

type WriteStep<T> =
  | { index: number; kind: "row" }
  | { kind: "batch"; members: readonly Indexed<T>[]; statement: PlannedQuery };

const rowSteps = <T>(indexes: Iterable<number>) =>
  Array.from(indexes, (index): WriteStep<T> => ({ index, kind: "row" }));

const columnsOf = (values: Readonly<Record<string, JsonValue>>) =>
  JSON.stringify(Object.keys(values).toSorted());

/**
 * Consecutive items, in the order given, that write the same columns and no record twice share a
 * statement, so no row is written before one given ahead of it. An item `keyOf` returns null for,
 * and a run of one, is written by its row's own statement.
 */
const batchSteps = <T>(
  items: readonly T[],
  keyOf: (item: T) => { columns: string; record: string } | null,
  compileBatch: (members: readonly Indexed<T>[]) => PlannedQuery,
): WriteStep<T>[] => {
  const runs: { columns: string | null; members: Indexed<T>[]; records: Set<string> }[] = [];
  for (const [index, item] of items.entries()) {
    const key = keyOf(item);
    const run = runs.at(-1);
    if (key && run?.columns === key.columns && !run.records.has(key.record)) {
      run.members.push({ index, item });
      run.records.add(key.record);
    } else {
      runs.push({
        columns: key?.columns ?? null,
        members: [{ index, item }],
        records: new Set(key ? [key.record] : []),
      });
    }
  }
  return runs.map(({ members }): WriteStep<T> => {
    const [only, ...rest] = members;
    return only && rest.length === 0
      ? { index: only.index, kind: "row" }
      : { kind: "batch", members, statement: compileBatch(members) };
  });
};

const writesNothing = (update: RowUpdate) => Object.keys(update.values).length === 0;

/** Compiled up front, every way the write may be made, so a bad value fails before any is tried. */
const planUpdates = (object: ObjectBinding, updates: readonly RowUpdate[]) => {
  const everyColumn = object.columns.map((column) => column.column);
  const statements = updates.map((update) =>
    writesNothing(update)
      ? compileGetMany(object, [update.recordId], everyColumn)
      : compileUpdate(object, update.recordId, update.values),
  );
  const batched = batchSteps(
    updates,
    (update) => ({ columns: columnsOf(update.values), record: update.recordId }),
    (members) => {
      const runUpdates = members.map(({ item }) => item);
      return runUpdates.every(writesNothing)
        ? compileMatchIds(
            object,
            runUpdates.map((update) => update.recordId),
            everyColumn,
          )
        : compileUpdateBatch(object, runUpdates);
    },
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
  const inOrder = rowSteps<RowUpdate>(updates.keys());
  // Without a lock, sorted by record id, so two such writes meet the rows in the same order.
  const byRecord = rowSteps<RowUpdate>(
    [...updates.keys()].toSorted((a, b) => {
      const left = updates[a]?.recordId ?? "";
      const right = updates[b]?.recordId ?? "";
      if (left === right) {
        return a - b;
      }
      return left < right ? -1 : 1;
    }),
  );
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
  const write = async (
    scope: TransactionScope,
    steps: readonly WriteStep<RowUpdate>[],
    stepDown: StepDown,
  ) => {
    const rows: SourceRow[] = [];
    for (const step of steps) {
      if (step.kind === "row") {
        const compiled = statements[step.index];
        const result = compiled ? await scope.query(compiled) : [];
        const [row] = result;
        if (result.length > 1) {
          throw keyNotUnique("Updating");
        }
        if (!compiled || !row) {
          throw notFoundError(`Record ${updates[step.index]?.recordId ?? ""} not found.`);
        }
        rows[step.index] = readRow(compiled.plan, row);
        continue;
      }
      const { members, statement } = step;
      const result = await steppingDown(stepDown, "locked", isBatchRefused, () =>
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
  const stepsIn = { batched, locked: inOrder, unlocked: byRecord } satisfies Record<
    WriteMode,
    readonly WriteStep<RowUpdate>[]
  >;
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
    return { before, rows: await write(scope, stepsIn[mode], stepDown) };
  };
};

type InsertRow = Readonly<Record<string, JsonValue>>;

interface PlannedInsert {
  id: string | null;
  values: InsertRow;
}

const unmatchedBatch = (stepDown: StepDown) => {
  stepDown.next = "locked";
  return queryError("The database returned new records under other ids than given.");
};

/**
 * Runs of rows that name their ids are batched and matched back by id; the rest are a statement
 * each, since nothing promises a batch returns its rows in order. A batch whose ids come back
 * spelled otherwise (a trigger's, or the database's own) is written row by row instead.
 */
const planInsert = (object: ObjectBinding, rows: readonly InsertRow[]) => {
  const statements = rows.map((values) => compileInsert(object, values));
  const keyed = keyColumnsOf(object) !== null;
  const planned = rows.map((values): PlannedInsert => ({
    id: keyed ? explicitIdOf(object, values) : null,
    values,
  }));
  const named = planned.flatMap(({ id }) => (id === null ? [] : [id]));
  const repeated = named.find((id, index) => named.indexOf(id) !== index);
  if (repeated !== undefined) {
    throw conflictError({ id: repeated, repeated: true });
  }
  const existing = named.length > 0 ? compileGetMany(object, named, []) : null;
  const batched = batchSteps(
    planned,
    ({ id, values }) => (id === null ? null : { columns: columnsOf(values), record: id }),
    (members) =>
      compileInsertBatch(
        object,
        members.map(({ item }) => item.values),
      ),
  );
  const oneByOne = rowSteps<PlannedInsert>(rows.keys());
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
    for (const step of mode === "batched" ? batched : oneByOne) {
      if (step.kind === "row") {
        const statement = statements[step.index];
        const text = statement ? await firstRow(scope, statement) : undefined;
        if (!statement || !text) {
          throw notFoundError("The database did not return the inserted record.");
        }
        inserted[step.index] = insertedRow(statement.plan, text);
        continue;
      }
      const { members, statement } = step;
      const result = await steppingDown(stepDown, "locked", isBatchRefused, () =>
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
