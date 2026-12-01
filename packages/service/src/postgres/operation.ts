import type { AccessMode } from "@repo/contract/data-source/data-source-schema";

import { compileMatchIds, readRow, REQUESTED_ALIAS } from "./compile.ts";
import { connectionKindOf } from "./errors.ts";
import type { ObjectBinding } from "./source.ts";
import type { SqlQuery } from "./sql.ts";
import type { Transaction, TransactionDriver, TransactionOptions } from "./transaction.ts";
import { runTransaction } from "./transaction.ts";

export interface SourceTarget {
  driver: () => Promise<TransactionDriver> | TransactionDriver;
  forget?: () => void;
}

export interface OperationOptions {
  accessMode: AccessMode;
  statementTimeoutMs: number;
}

export interface Operations {
  options: OperationOptions;
  /** A READ ONLY transaction whatever the source's mode: a read that returned survives a lost COMMIT. */
  read: <T>(work: (tx: Transaction) => Promise<T>, statementTimeoutMs?: number) => Promise<T>;
  /** In the source's own mode: for the writer and DDL. */
  run: <T>(
    work: (tx: Transaction) => Promise<T>,
    transactionOptions?: TransactionOptions,
  ) => Promise<T>;
  target: SourceTarget;
}

export const operationsOf = (target: SourceTarget, options: OperationOptions) => {
  const run: Operations["run"] = async (work, transactionOptions = options) => {
    try {
      return await runTransaction(await target.driver(), transactionOptions, work);
    } catch (error) {
      if (connectionKindOf(error) !== null) {
        target.forget?.();
      }

      throw error;
    }
  };

  return {
    options,
    read: async (work, statementTimeoutMs = options.statementTimeoutMs) =>
      await run(work, { accessMode: "read_only", statementTimeoutMs }),
    run,
    target,
  } satisfies Operations;
};

export const firstRow = async (tx: Transaction, query: SqlQuery) => {
  const [row] = await tx.query(query);

  return row;
};

export const firstNumber = async (
  tx: Transaction,
  query: SqlQuery,
  alias: string,
  fallback: number,
) => {
  const row = await firstRow(tx, query);
  const text = row?.[alias];

  return text === undefined || text === null ? fallback : Number(text);
};

export const matchIn = async (
  tx: Transaction,
  object: ObjectBinding,
  recordIds: string[],
  select: string[],
) => {
  const compiled = compileMatchIds(object, recordIds, select);
  const rows = await tx.query(compiled);

  return rows.flatMap((row) => {
    const requested = row[REQUESTED_ALIAS];

    if (requested === undefined || requested === null) {
      return [];
    }

    return [{ requested, row: readRow(compiled.plan, row) }];
  });
};
