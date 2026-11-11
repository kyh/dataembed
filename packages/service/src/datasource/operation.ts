import type { AccessMode } from "@repo/contract/data-source/data-source-schema";

import { DataSourceError } from "./errors";
import type { MatchedId, ObjectBinding } from "./source";
import { compileMatchIds, readRow, REQUESTED_ALIAS } from "./compile";
import type { DataSourceSql } from "./pool-cache";
import type { SqlQuery } from "./sql";
import type { TransactionOptions, TransactionScope } from "./transaction";
import { runTransaction } from "./transaction";

export interface SourceTarget {
  forget: () => void;
  pool: () => Promise<DataSourceSql>;
}

export interface OperationOptions {
  accessMode: AccessMode;
  onSchemaMismatch?: () => void;
  statementTimeoutMs: number;
}

export interface Operations {
  options: OperationOptions;
  /** A READ ONLY transaction whatever the source's mode: a read that returned survives a lost COMMIT. */
  read: <T>(
    work: (scope: TransactionScope) => Promise<T>,
    statementTimeoutMs?: number,
  ) => Promise<T>;
  /** In the source's own mode: for the writer and DDL. */
  run: <T>(
    work: (scope: TransactionScope) => Promise<T>,
    transactionOptions?: TransactionOptions,
  ) => Promise<T>;
  target: SourceTarget;
}

export const operationsOf = (target: SourceTarget, options: OperationOptions): Operations => {
  const run: Operations["run"] = async (work, transactionOptions = options) => {
    try {
      return await runTransaction(await target.pool(), transactionOptions, work);
    } catch (error) {
      if (error instanceof DataSourceError && error.connectionKind !== null) {
        // The pool is forgotten at once; the transactions in it drain to their own end.
        target.forget();
      }
      if (error instanceof DataSourceError && error.code === "schema_mismatch") {
        options.onSchemaMismatch?.();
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
  };
};

export const firstRow = async (scope: TransactionScope, query: SqlQuery) => {
  const [row] = await scope.query(query);
  return row;
};

export const firstNumber = async (
  scope: TransactionScope,
  query: SqlQuery,
  alias: string,
  fallback: number,
) => {
  const row = await firstRow(scope, query);
  const text = row?.[alias];
  return text === undefined || text === null ? fallback : Number(text);
};

export const matchIn = async (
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
