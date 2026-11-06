/**
 * What the Postgres reader and writer share: where their transactions run (`SourceTarget`) and
 * how (`operationsOf`: admitted, under the source's access mode and statement timeout, forgetting
 * the pool once its connection failed), and the statements both read with.
 */
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";

import { DataSourceError } from "../errors";
import type { MatchedId, ObjectBinding } from "../source";
import { compileMatchIds, readRow, REQUESTED_ALIAS } from "./compile";
import type { CommitAnswer } from "./outcome";
import { commitStatus } from "./outcome";
import type { DataSourceSql, SideTarget } from "./pool-cache";
import { endpointOf, withSideConnection } from "./pool-cache";
import type { SqlQuery } from "./sql";
import type { Opened, Opening, TransactionOptions, TransactionScope } from "./transaction";
import { runTransaction } from "./transaction";

/** Runs one transaction of a source's when it may (e.g. once a share of the pool is free). */
export type Admit = <T>(transaction: () => Promise<T>) => Promise<T>;

/** One read of a transaction's state, on a dedicated connection (see `outcome.ts`). */
type CommitCheck = (xid: string) => Promise<CommitAnswer>;

/**
 * Runs `work` with `check`: one read of a transaction's state each (`commitStatus`), on one
 * dedicated connection to the source opened for it (the recovery sweep's).
 */
export type CommitChecks = <T>(work: (check: CommitCheck) => Promise<T>) => Promise<T>;

/** Where a source's transactions run. */
export interface SourceTarget {
  /** Forgets the pool after its connection failed, so the next call opens a fresh one. */
  forget: () => void;
  /** The pool, resolved per transaction (an external source's opens on first use). */
  pool: () => Promise<DataSourceSql>;
  /** How to reach its server on a dedicated connection. */
  side: SideTarget;
  /** The role it connects as, for messages. */
  user: string;
}

export interface OperationOptions {
  accessMode: AccessMode;
  /** Gates each transaction (the workspace database's share of our pool); none: runs at once. */
  admit?: Admit;
  statementTimeoutMs: number;
}

/** A source's transactions, as its reader and writer run them. */
export interface Operations {
  options: OperationOptions;
  /** Runs `work` in one transaction (see `runTransaction`), admitted (`OperationOptions.admit`). */
  run: <T>(
    opening: Opening,
    work: (scope: TransactionScope, opened: Opened) => Promise<T>,
    transactionOptions?: TransactionOptions,
  ) => Promise<T>;
  target: SourceTarget;
}

export const operationsOf = (target: SourceTarget, options: OperationOptions): Operations => {
  const admit: Admit = options.admit ?? ((transaction) => transaction());
  return {
    options,
    run: (opening, work, transactionOptions = options) =>
      admit(async () => {
        try {
          const sql = await target.pool();
          return await runTransaction(
            { side: target.side, sql, user: target.user },
            transactionOptions,
            opening,
            work,
          );
        } catch (error) {
          if (error instanceof DataSourceError && error.code === "connection") {
            // The pool is forgotten at once; the transactions in it drain to their own end.
            target.forget();
          }
          throw error;
        }
      }),
    target,
  };
};

/** `checkCommits` on a dedicated connection to `side`'s server. */
export const commitChecksOn =
  (side: SideTarget): CommitChecks =>
  (work) =>
    withSideConnection(side, (sql) => work((xid) => commitStatus(sql, xid, endpointOf(side))));

export const firstRow = async (scope: TransactionScope, query: SqlQuery) => {
  const [row] = await scope.query(query);
  return row;
};

/** The first row's `alias` value as a number (`fallback` when absent). */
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

/** Each id next to the row it names (see `compileMatchIds`), in `scope`. */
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
