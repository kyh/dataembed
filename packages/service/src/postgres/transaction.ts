import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import pTimeout from "p-timeout";
import type postgres from "postgres";

import type { TextRow } from "./compile.ts";
import { connectionFailureOf, hasErrorCode } from "./connect.ts";
import { toDataSourceError } from "./driver-error.ts";
import {
  assertBetween,
  lostCommitError,
  queryError,
  replicaError,
  timeoutError,
} from "./errors.ts";
import {
  DEADLINE_GRACE_MS,
  localSetting,
  MAX_LOCK_TIMEOUT_MS,
  MAX_STATEMENT_TIMEOUT_MS,
  MIN_STATEMENT_TIMEOUT_MS,
  sessionSettings,
} from "./limits.ts";
import type { DataSourceSql } from "./pool-cache.ts";
import type { SqlQuery } from "./sql.ts";

export interface TransactionOptions {
  accessMode: AccessMode;
  statementTimeoutMs: number;
}

export interface Transaction {
  execute: (query: SqlQuery) => Promise<number>;
  query: (query: SqlQuery) => Promise<TextRow[]>;
}

interface Cancellable {
  cancel: () => void;
}

/** A statement sent in a transaction: its rows once it answers, and a way to stop it before. */
export interface SentStatement extends Cancellable {
  result: Promise<{ count: number; rows: readonly postgres.Row[] }>;
}

/** What a transaction's statements go through: postgres.js's own, or a bridge's. */
interface TransactionChannel {
  send: (query: SqlQuery) => SentStatement;
}

/**
 * Runs `work` in one transaction, which commits once it resolves and rolls back if it throws. A
 * direct source's is postgres.js's `begin` (`postgresDriver`); a local source's, its bridge's.
 */
export interface TransactionDriver {
  begin: (readOnly: boolean, work: (tx: TransactionChannel) => Promise<void>) => Promise<void>;
}

export const postgresDriver = (sql: Pick<DataSourceSql, "begin">) =>
  ({
    begin: async (readOnly, work) => {
      await sql.begin(
        `${readOnly ? "read only" : "read write"} isolation level read committed`,
        async (tx) => {
          await work({
            send: (query) => {
              const pending = tx.unsafe(query.text, query.params);

              return {
                cancel: () => {
                  pending.cancel();
                },
                result: pending.then((rows) => ({ count: rows.count, rows })),
              };
            },
          });
        },
      );
    },
  }) satisfies TransactionDriver;

interface TransactionState<T> {
  abandoned: boolean;
  began: boolean;
  committing: boolean;
  result?: { value: T };
}

const isSqlText = (value: unknown): value is string | null =>
  value === null || typeof value === "string";

const toTextRow = (row: postgres.Row) => {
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
  assertBetween(
    statementTimeoutMs,
    MIN_STATEMENT_TIMEOUT_MS,
    MAX_STATEMENT_TIMEOUT_MS,
    "Statement timeout (ms)",
  );
};

const openingStatement = (options: TransactionOptions) => {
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
  } satisfies SqlQuery;
};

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
  driver: TransactionDriver,
  options: TransactionOptions,
  work: (opened: Transaction) => Promise<T>,
) => {
  assertTimeout(options.statementTimeoutMs);
  const readOnly = options.accessMode === "read_only";
  const inflight = new Set<Cancellable>();
  const state: TransactionState<T> = { abandoned: false, began: false, committing: false };

  const transaction = driver.begin(readOnly, async (tx) => {
    state.began = true;

    const send = async (query: SqlQuery) => {
      if (state.abandoned) {
        throw timeoutError();
      }

      const pending = tx.send(query);
      inflight.add(pending);

      try {
        return await pending.result;
      } finally {
        inflight.delete(pending);
      }
    };

    const opened: Transaction = {
      execute: async (query) => {
        const result = await send(query);

        return result.count;
      },
      query: async (query) => {
        const { rows } = await send(query);

        return rows.map(toTextRow);
      },
    };

    const [, value] = await Promise.all([opened.query(openingStatement(options)), work(opened)]);

    if (state.abandoned) {
      throw timeoutError();
    }

    state.result = { value };
    state.committing = true;
  });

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
