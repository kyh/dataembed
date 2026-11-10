// READ COMMITTED is pinned: a write that locks, then reads, needs a fresh snapshot per statement.
// The first statement carries no parameters: postgres.js sends a parameterized statement in two
// halves, and the settings (`set_config(…, true)`, which PgBouncer's transaction mode allows) must
// be armed before any is. A client deadline backs up `statement_timeout`; a write whose COMMIT got
// no answer may have been saved (`lostCommitError`).
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type postgres from "postgres";

import { withDeadline } from "../deadline";
import { lostCommitError, queryError, timeoutError, validationError } from "./errors";
import type { TextRow } from "./compile";
import { classifyConnectionError, isConnectionFailure } from "./connect";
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

const assertTimeout = (statementTimeoutMs: number) => {
  if (
    !Number.isInteger(statementTimeoutMs) ||
    statementTimeoutMs < MIN_STATEMENT_TIMEOUT_MS ||
    statementTimeoutMs > MAX_STATEMENT_TIMEOUT_MS
  ) {
    throw validationError(
      `Statement timeout must be between ${MIN_STATEMENT_TIMEOUT_MS} and ${MAX_STATEMENT_TIMEOUT_MS} ms.`,
    );
  }
};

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
    const lost = cause instanceof Error && isConnectionFailure(cause);
    if (lost || state.abandoned) {
      throw lostCommitError(
        lost ? classifyConnectionError(cause).kind : "timeout",
        cause instanceof Error ? cause : undefined,
      );
    }
  }
  throw toDataSourceError(cause);
};

export const runTransaction = async <T>(
  sql: DataSourceSql,
  options: TransactionOptions,
  work: (scope: TransactionScope) => Promise<T>,
) => {
  assertTimeout(options.statementTimeoutMs);
  const first = openingStatement(options);
  const readOnly = options.accessMode === "read_only";
  const inflight = new Set<Cancellable>();
  const state: TransactionState<T> = { abandoned: false, committing: false };

  const transaction = sql.begin(
    `${readOnly ? "read only" : "read write"} isolation level read committed`,
    async (tx) => {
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
      await scope.query(first);
      const value = await work(scope);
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
    await withDeadline(transaction, options.statementTimeoutMs + DEADLINE_GRACE_MS, {
      error: timeoutError,
      onExpire: () => {
        state.abandoned = true;
        for (const pending of inflight) {
          pending.cancel();
        }
      },
    });
  } catch (error) {
    return afterFailure(state, readOnly, error);
  }
  if (!state.result) {
    throw queryError();
  }
  return state.result.value;
};
