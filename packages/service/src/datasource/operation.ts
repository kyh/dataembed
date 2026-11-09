import type { AccessMode } from "@repo/contract/data-source/data-source-schema";

import { DataSourceError } from "./errors";
import type { MatchedId, ObjectBinding } from "./source";
import { compileMatchIds, readRow, REQUESTED_ALIAS } from "./compile";
import type { DataSourceSql } from "./pool-cache";
import type { SqlQuery } from "./sql";
import type { Opening, TransactionOptions, TransactionScope } from "./transaction";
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
  run: <T>(
    opening: Opening,
    work: (scope: TransactionScope) => Promise<T>,
    transactionOptions?: TransactionOptions,
  ) => Promise<T>;
  target: SourceTarget;
}

export const operationsOf = (target: SourceTarget, options: OperationOptions): Operations => ({
  options,
  run: async (opening, work, transactionOptions = options) => {
    try {
      return await runTransaction(await target.pool(), transactionOptions, opening, work);
    } catch (error) {
      if (error instanceof DataSourceError && error.code === "connection") {
        // The pool is forgotten at once; the transactions in it drain to their own end.
        target.forget();
      }
      if (error instanceof DataSourceError && error.code === "schema_mismatch") {
        options.onSchemaMismatch?.();
      }
      throw error;
    }
  },
  target,
});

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
