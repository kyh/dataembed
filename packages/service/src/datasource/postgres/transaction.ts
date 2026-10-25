/**
 * Every data-source operation runs in one transaction that pins its own session settings
 * (`SET LOCAL` via `set_config(…, true)`, which PgBouncer's transaction mode allows, unlike
 * startup parameters): statement, lock and idle timeouts, plus the formatting settings the text
 * normalizer relies on (UTC, ISO dates, full float precision). Read-only sources run in a
 * `READ ONLY` transaction, so the server itself refuses writes.
 *
 * A client-side deadline backs up `statement_timeout` for servers that ignore it: when it fires,
 * in-flight queries are cancelled and the operation fails with a timeout immediately.
 */
import { setTimeout as delay } from "node:timers/promises";

import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type postgres from "postgres";

import { queryError, timeoutError, validationError } from "../errors";
import type { DataSourceSql } from "../pool-cache";
import type { TextRow } from "./compile";
import { toDataSourceError } from "./driver-error";
import type { SqlQuery } from "./sql";

/** Extra time the client allows beyond `statement_timeout` (connect, queueing, round trips). */
export const DEADLINE_GRACE_MS = 10_000;
/** Longest wait for a row or table lock. */
export const MAX_LOCK_TIMEOUT_MS = 5000;
export const MIN_STATEMENT_TIMEOUT_MS = 100;
export const MAX_STATEMENT_TIMEOUT_MS = 10 * 60_000;

/** An in-flight query, as far as the deadline is concerned. */
interface Cancellable {
  cancel: () => void;
}

/** Shared between the transaction callback and the caller. */
interface Outcome<T> {
  /** Set when the deadline fired: statements not yet sent must not run (the caller gave up). */
  abandoned: boolean;
  result?: { value: T };
}

export interface TransactionOptions {
  accessMode: AccessMode;
  statementTimeoutMs: number;
}

/** What a unit of work can do inside the transaction. */
export interface TransactionScope {
  /** Runs a statement and returns its affected-row count. */
  execute: (query: SqlQuery) => Promise<number>;
  /** Runs a statement whose selected values are all text (or NULL). */
  query: (query: SqlQuery) => Promise<TextRow[]>;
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

const sessionSettings = (options: TransactionOptions): SqlQuery => ({
  params: [
    String(options.statementTimeoutMs),
    String(Math.min(options.statementTimeoutMs, MAX_LOCK_TIMEOUT_MS)),
    String(options.statementTimeoutMs + DEADLINE_GRACE_MS),
  ],
  text: `SELECT set_config('statement_timeout', $1, true)::text AS "a",
  set_config('lock_timeout', $2, true)::text AS "b",
  set_config('idle_in_transaction_session_timeout', $3, true)::text AS "c",
  set_config('TimeZone', 'UTC', true)::text AS "d",
  set_config('DateStyle', 'ISO, YMD', true)::text AS "e",
  set_config('extra_float_digits', '3', true)::text AS "f"`,
});

/**
 * Settles with `work`, or rejects with a timeout after `ms` (calling `onTimeout` first so the
 * caller can cancel what is still running).
 */
export const withDeadline = async <T>(work: Promise<T>, ms: number, onTimeout: () => void) => {
  const controller = new AbortController();
  const deadline = async () => {
    await delay(ms, undefined, { signal: controller.signal });
    onTimeout();
    throw timeoutError();
  };
  try {
    return await Promise.race([work, deadline()]);
  } finally {
    controller.abort();
  }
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

/**
 * Runs `work` in a transaction on `sql` with the session settings above. Any failure (including
 * a validation error thrown by `work`) rolls the transaction back and surfaces as a
 * `DataSourceError`.
 */
export const runTransaction = async <T>(
  sql: DataSourceSql,
  options: TransactionOptions,
  work: (scope: TransactionScope) => Promise<T>,
) => {
  assertTimeout(options.statementTimeoutMs);
  const inflight = new Set<Cancellable>();
  const outcome: Outcome<T> = { abandoned: false };

  const transaction = sql.begin(
    options.accessMode === "read_only" ? "read only" : "read write",
    async (tx) => {
      const send = async (query: SqlQuery) => {
        if (outcome.abandoned) {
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
      await scope.query(sessionSettings(options));
      const value = await work(scope);
      // The deadline fired while `work` ran (in code of its own, past any statement): the caller
      // was told this failed, so it must not commit.
      if (outcome.abandoned) {
        throw timeoutError();
      }
      outcome.result = { value };
    },
  );

  try {
    await withDeadline(transaction, options.statementTimeoutMs + DEADLINE_GRACE_MS, () => {
      outcome.abandoned = true;
      for (const pending of inflight) {
        pending.cancel();
      }
    });
  } catch (error) {
    throw toDataSourceError(error);
  }
  if (!outcome.result) {
    throw queryError();
  }
  return outcome.result.value;
};
