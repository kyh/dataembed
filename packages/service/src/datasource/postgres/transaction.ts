/**
 * Every data-source operation runs in one transaction, `BEGIN … ISOLATION LEVEL READ COMMITTED`
 * (pinned: a write that locks, then reads, needs a fresh snapshot per statement, which a role's
 * REPEATABLE READ default would deny it). Read-only sources run `READ ONLY`, so the server itself
 * refuses writes.
 *
 * Its first statement carries no parameters (its values are validated integers and escaped
 * literals): postgres.js sends a statement with parameters in two halves (its text, then its
 * values once the server described it), and the settings must be armed before any statement
 * that is. It pins the session settings (`SET LOCAL` via `set_config(…, true)`, which PgBouncer's
 * transaction mode allows, unlike startup parameters): statement, lock and idle timeouts,
 * `tcp_user_timeout` and keepalives (an orphan whose client is gone ends within seconds), and the
 * formatting settings the text normalizer relies on (UTC, ISO dates, full float precision); and,
 * when the operation asks, an advisory key (`ObjectKey`), after the settings, so its wait is
 * bounded by the lock timeout.
 *
 * A client-side deadline backs up `statement_timeout` for servers that ignore it: when it fires,
 * in-flight queries are cancelled and the operation fails with a timeout immediately. A write
 * whose COMMIT got no answer (the connection broke, or the deadline fired, while it was on its
 * way) may have been saved: it fails as a `connection` error saying so (`lostCommitError`). A
 * `READ ONLY` transaction stands once its work returned, however its COMMIT ends: it wrote
 * nothing.
 */
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import type postgres from "postgres";

import { withDeadline } from "../../deadline";
import { lostCommitError, queryError, timeoutError, validationError } from "../errors";
import type { TextRow } from "./compile";
import { classifyConnectionError, isConnectionFailure } from "./connect";
import { toDataSourceError } from "./driver-error";
import {
  DEADLINE_GRACE_MS,
  LIVENESS_SETTINGS,
  localSetting,
  MAX_LOCK_TIMEOUT_MS,
  MAX_STATEMENT_TIMEOUT_MS,
  MIN_STATEMENT_TIMEOUT_MS,
  SOURCE_IDLE_TIMEOUT_MS,
} from "./limits";
import type { DataSourceSql } from "./pool-cache";
import type { SqlQuery } from "./sql";

export interface TransactionOptions {
  accessMode: AccessMode;
  statementTimeoutMs: number;
}

/**
 * An advisory key held exclusively for the transaction (`pg_advisory_xact_lock(bigint)`): a
 * 64-bit key (`advisoryKeyOf`), so keys of different names in one database practically never
 * meet; two that did would only add a wait, bounded by the lock timeout.
 */
export interface ObjectKey {
  key: bigint;
}

/** What a transaction's first statement does besides its settings (see the module comment). */
export interface Opening {
  objectKey?: ObjectKey | null;
}

/** What a unit of work can do inside the transaction. */
export interface TransactionScope {
  /** Runs a statement and returns its affected-row count. */
  execute: (query: SqlQuery) => Promise<number>;
  /** Runs a statement whose selected values are all text (or NULL). */
  query: (query: SqlQuery) => Promise<TextRow[]>;
}

/** An in-flight query, as far as the deadline is concerned. */
interface Cancellable {
  cancel: () => void;
}

/** Shared between the transaction callback and the caller. */
interface TransactionState<T> {
  /** Set when the deadline fired: statements not yet sent must not run (the caller gave up). */
  abandoned: boolean;
  /** Set once the work returned: the COMMIT is on its way. */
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

const setting = (name: string, value: string | number) => `${localSetting(name, value)}::text`;

const lockCall = ({ key }: ObjectKey) => {
  if (key < -(2n ** 63n) || key >= 2n ** 63n) {
    throw validationError("An object key must be a 64-bit integer.");
  }
  return `pg_advisory_xact_lock((${key})::bigint)::text`;
};

/** The first statement (see the module comment): no parameters. */
const openingStatement = (options: TransactionOptions, opening: Opening): SqlQuery => {
  const columns: [string, string][] = [
    ["s_statement", setting("statement_timeout", options.statementTimeoutMs)],
    ["s_lock", setting("lock_timeout", Math.min(options.statementTimeoutMs, MAX_LOCK_TIMEOUT_MS))],
    ["s_idle", setting("idle_in_transaction_session_timeout", SOURCE_IDLE_TIMEOUT_MS)],
    ...LIVENESS_SETTINGS.map(([name, value]): [string, string] => [
      `s_${name}`,
      setting(name, value),
    ]),
    ["s_zone", setting("TimeZone", "UTC")],
    ["s_dates", setting("DateStyle", "ISO, YMD")],
    ["s_floats", setting("extra_float_digits", 3)],
  ];
  if (opening.objectKey) {
    columns.push(["object_key", lockCall(opening.objectKey)]);
  }
  return {
    params: [],
    text: `SELECT ${columns.map(([alias, expression]) => `${expression} AS "${alias}"`).join(",\n  ")}`,
  };
};

/**
 * What a transaction that failed to finish becomes (see the module comment): the value of a
 * `READ ONLY` work that returned, else the error to throw.
 */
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

/**
 * Runs `work` in a transaction on `sql` (see the module comment): `opening` says what its first
 * statement also does. Any failure (including a validation error thrown by `work`) rolls the
 * transaction back and surfaces as a `DataSourceError`.
 */
export const runTransaction = async <T>(
  sql: DataSourceSql,
  options: TransactionOptions,
  opening: Opening,
  work: (scope: TransactionScope) => Promise<T>,
) => {
  assertTimeout(options.statementTimeoutMs);
  const first = openingStatement(options, opening);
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
