import type { AccessMode } from "@repo/contract/data-source/data-source-schema";

import { compileMatchIds, readRow, REQUESTED_ALIAS } from "./compile";
import { connectionKindOf } from "./errors";
import type { DataSourceSql } from "./pool-cache";
import type { ObjectBinding } from "./source";
import type { SqlQuery } from "./sql";
import type { Transaction, TransactionOptions } from "./transaction";
import { runTransaction } from "./transaction";

export interface SourceTarget {
  forget: () => void;
  pool: () => Promise<DataSourceSql>;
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
      return await runTransaction(await target.pool(), transactionOptions, work);
    } catch (error) {
      if (connectionKindOf(error) !== null) {
        target.forget();
      }

      throw error;
    }
  };

  return {
    options,
    read: (work, statementTimeoutMs = options.statementTimeoutMs) =>
      run(work, { accessMode: "read_only", statementTimeoutMs }),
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
