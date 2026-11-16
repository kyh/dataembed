// READ COMMITTED is pinned: a write that locks, then reads, needs a fresh snapshot per statement.
// The settings (`set_config(…, true)`, which PgBouncer's transaction mode allows) take no
// parameters, so postgres.js pipelines the work's first statement behind them and the server arms
// them before parsing it. A client deadline backs up `statement_timeout`; a write whose COMMIT got
// no answer may have been saved (`lostCommitError`).
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import pTimeout from "p-timeout";
import type postgres from "postgres";

import { assertBetween, lostCommitError, queryError, replicaError, timeoutError } from "./errors";
import type { TextRow } from "./compile";
import { connectionFailureOf, hasErrorCode } from "./connect";
import { toDataSourceError } from "./driver-error";
import {
  DEADLINE_GRACE_MS,
  localSetting,
  MAX_LOCK_TIMEOUT_MS,
  MAX_STATEMENT_TIMEOUT_MS,
  MIN_STATEMENT_TIMEOUT_MS,
  sessionSettings,
} from "./limits";
import type { DataSourceSql } from "./pool-cache";
import type { SqlQuery } from "./sql";

export interface TransactionOptions {
  accessMode: AccessMode;
  statementTimeoutMs: number;
}

export interface TransactionScope {
  execute: (query: SqlQuery) => Promise<number>;
  query: (query: SqlQuery) => Promise<TextRow[]>;
}

interface Cancellable {
  cancel: () => void;
}

interface TransactionState<T> {
  /** Set when the deadline fired: statements not yet sent must not run (the caller gave up). */
  abandoned: boolean;
  /** Set once the server accepted BEGIN. */
  began: boolean;
  committing: boolean;
  result?: { value: T };
}

const isSqlText = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

const toTextRow = (row: postgres.Row): TextRow => {
  const values: Record<string, string | null> = {};
  for (const [name, value] of Object.entries(row)) {
    if (!isSqlText(value)) {
      throw queryError("The database returned a value of an unexpected type.");
    }
    values[name] = value;
  }
  return values;
};

const assertTimeout = (statementTimeoutMs: number) =>
  assertBetween(
    statementTimeoutMs,
    MIN_STATEMENT_TIMEOUT_MS,
    MAX_STATEMENT_TIMEOUT_MS,
    "Statement timeout (ms)",
  );

const openingStatement = (options: TransactionOptions): SqlQuery => {
  const settings: (readonly [name: string, value: string | number])[] = [
    ...sessionSettings({
      lockTimeoutMs: Math.min(options.statementTimeoutMs, MAX_LOCK_TIMEOUT_MS),
      statementTimeoutMs: options.statementTimeoutMs,
    }),
    ["extra_float_digits", 3],
  ];
  return {
    params: [],
    text: `SELECT ${settings.map(([name, value]) => `${localSetting(name, value)} AS "s_${name}"`).join(",\n  ")}`,
  };
};

/** A `READ ONLY` work that returned stands however its COMMIT ends: it wrote nothing. */
const afterFailure = <T>(state: TransactionState<T>, readOnly: boolean, cause: unknown) => {
  if (state.committing && state.result) {
    if (readOnly) {
      return state.result.value;
    }
    const lost = cause instanceof Error ? connectionFailureOf(cause) : null;
    if (lost !== null || state.abandoned) {
      throw lostCommitError(lost ?? "timeout", cause instanceof Error ? cause : undefined);
    }
  }
  // Only a server in recovery refuses `BEGIN READ WRITE` itself; inside a transaction 0A000 is a
  // statement the relation doesn't support.
  if (
    !readOnly &&
    !state.began &&
    cause instanceof Error &&
    hasErrorCode(cause) &&
    cause.code === "0A000"
  ) {
    throw replicaError(cause);
  }
  throw toDataSourceError(cause);
};

export const runTransaction = async <T>(
  sql: Pick<DataSourceSql, "begin">,
  options: TransactionOptions,
  work: (scope: TransactionScope) => Promise<T>,
) => {
  assertTimeout(options.statementTimeoutMs);
  const readOnly = options.accessMode === "read_only";
  const inflight = new Set<Cancellable>();
  const state: TransactionState<T> = { abandoned: false, began: false, committing: false };

  const transaction = sql.begin(
    `${readOnly ? "read only" : "read write"} isolation level read committed`,
    async (tx) => {
      state.began = true;
      const send = async (query: SqlQuery) => {
        if (state.abandoned) {
          throw timeoutError();
        }
        const pending = tx.unsafe(query.text, query.params);
        inflight.add(pending);
        try {
          return await pending;
        } finally {
          inflight.delete(pending);
        }
      };
      const scope: TransactionScope = {
        execute: async (query) => {
          const result = await send(query);
          return result.count;
        },
        query: async (query) => {
          const rows = await send(query);
          return rows.map(toTextRow);
        },
      };
      const [, value] = await Promise.all([scope.query(openingStatement(options)), work(scope)]);
      // The deadline fired while `work` ran (in code of its own, past any statement): the caller
      // was told this failed, so it must not commit.
      if (state.abandoned) {
        throw timeoutError();
      }
      state.result = { value };
      state.committing = true;
    },
  );

  try {
    await pTimeout(transaction, {
      fallback: () => {
        state.abandoned = true;
        for (const pending of inflight) {
          pending.cancel();
        }
        throw timeoutError();
      },
      milliseconds: options.statementTimeoutMs + DEADLINE_GRACE_MS,
    });
  } catch (error) {
    return afterFailure(state, readOnly, error);
  }
  if (!state.result) {
    throw queryError();
  }
  return state.result.value;
};
