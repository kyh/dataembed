/**
 * Every data-source operation runs in one transaction, `BEGIN … ISOLATION LEVEL READ COMMITTED`
 * (pinned: a write that locks, then reads, needs a fresh snapshot per statement, which a role's
 * REPEATABLE READ default would deny it). Read-only sources, and proves of any source, run
 * `READ ONLY`, so the server itself refuses writes.
 *
 * Its first statement carries no parameters (its values are validated integers and escaped
 * literals): postgres.js sends a statement with parameters in two halves (its text, then its
 * values once the server described it), and the settings must be armed before any statement
 * that is. It pins the session settings (`SET LOCAL` via `set_config(…, true)`, which PgBouncer's
 * transaction mode allows, unlike startup parameters): statement, lock and idle timeouts,
 * `tcp_user_timeout` and keepalives (an orphan whose client is gone ends within seconds), and the
 * formatting settings the text normalizer relies on (UTC, ISO dates, full float precision). It
 * also reports its backend and start (to end it from elsewhere), and, as the operation asks:
 * - the object's advisory key (`ObjectKey`), after the settings, so its wait is bounded by the
 *   lock timeout;
 * - for a write, its transaction id and the server's identity (the parts the role reads,
 *   `withIdentity`), so a COMMIT whose reply never comes can be resolved (`outcome.ts`), and a
 *   durable COMMIT (`DURABLE_COMMIT_SQL`: never acknowledged before it is flushed, so no crash
 *   takes back a COMMIT the write was told of);
 * - for a write, which of the functions record writes need (`WRITE_FUNCTIONS`) the role may not
 *   run; for a prove, whether it may take the object's key shared (`PROVE_FUNCTIONS`).
 * A server that refuses one of them fails the operation before any work, naming it
 * (`refusedFunctionError`).
 *
 * A client-side deadline backs up `statement_timeout` for servers that ignore it: when it fires,
 * in-flight queries are cancelled and the operation fails with a timeout immediately. A
 * transaction the client gave up on (the deadline fired) or whose connection was lost is ended on
 * the server from a dedicated connection (`endSessionOn`). A COMMIT that failed without a
 * definite answer (the connection broke, or the deadline fired, while it was on its way) is
 * resolved there (`resolveCommit`): committed, the write's value is returned; aborted, its error
 * is thrown; unknown, an `outcome_unknown` error. A `READ ONLY` transaction stands once its work
 * returned, however its COMMIT ends: it wrote nothing.
 */
import type { AccessMode } from "@repo/contract/data-source/data-source-schema";
import { LIVENESS_SETTINGS, localSetting } from "@repo/db/session-limits";
import postgres from "postgres";

import { withDeadline } from "../../deadline";
import { DataSourceError, queryError, timeoutError, validationError } from "../errors";
import type { DataSourceSql, SideTarget } from "./pool-cache";
import { endpointOf } from "./pool-cache";
import type { TextRow } from "./compile";
import { isConnectionFailure } from "./connect";
import { toDataSourceError } from "./driver-error";
import {
  DEADLINE_GRACE_MS,
  MAX_LOCK_TIMEOUT_MS,
  MAX_STATEMENT_TIMEOUT_MS,
  MIN_STATEMENT_TIMEOUT_MS,
  SOURCE_IDLE_TIMEOUT_MS,
} from "./limits";
import type { ReadableIdentity, ServerSession, TransactionId } from "./outcome";
import {
  DURABLE_COMMIT_SQL,
  endSessionOn,
  identityOf,
  isAmbiguousCommitFailure,
  isTransactionXid,
  identityColumns,
  resolveCommit,
  sessionOf,
  utcMicros,
  withIdentity,
} from "./outcome";
import type { SqlQuery } from "./sql";

/** The functions record writes need on a read-write source (see `refusedFunctionError`). */
export const WRITE_FUNCTIONS = [
  "pg_advisory_xact_lock(bigint)",
  "pg_advisory_xact_lock_shared(bigint)",
  "txid_current()",
  "txid_status(bigint)",
] as const;

/**
 * The functions a prove needs, on a source of either access mode: it takes the object's key
 * shared, so a delete of its records commits before it or waits for it.
 */
export const PROVE_FUNCTIONS = ["pg_advisory_xact_lock_shared(bigint)"] as const;

/** The functions an operation on a source needs, by what it does (see `functionsNeeded`). */
type NeededFunctions = readonly (typeof WRITE_FUNCTIONS)[number][];

export interface TransactionOptions {
  accessMode: AccessMode;
  statementTimeoutMs: number;
}

/** Where transactions run: a pool, and how to reach its server on a dedicated connection. */
export interface TransactionTarget {
  side: SideTarget;
  sql: DataSourceSql;
  /** The role it connects as, for messages. */
  user: string;
}

/**
 * An object's advisory key (or a managed schema's, which its DDL holds), transaction-scoped:
 * `pg_advisory_xact_lock[_shared](bigint)`, a 64-bit key (`advisoryKeyOf`), so keys of different
 * tables in one database (every workspace's managed tables share ours) practically never meet;
 * one that did would only add a wait, bounded by the lock timeout.
 */
export interface ObjectKey {
  key: bigint;
  mode: "exclusive" | "shared";
}

/** What a transaction's first statement does besides its settings (see the module comment). */
export interface Opening {
  /** Parameterless expressions the operation reads in the first statement: alias → SQL. */
  columns?: Readonly<Record<string, string>>;
  objectKey?: ObjectKey | null;
  /** A write: reads its transaction id and the server's identity, and resolves its COMMIT. */
  write?: boolean;
}

/** What a unit of work can do inside the transaction. */
export interface TransactionScope {
  /** Runs a statement and returns its affected-row count. */
  execute: (query: SqlQuery) => Promise<number>;
  /** Runs a statement whose selected values are all text (or NULL). */
  query: (query: SqlQuery) => Promise<TextRow[]>;
}

/** What the first statement reported: the opening's columns, and a write's transaction. */
export interface Opened {
  row: TextRow;
  /** Null unless the opening is a write. */
  transaction: TransactionId | null;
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
  /** Whether the first statement ran (its errors are a refused function's). */
  opened: boolean;
  /** A `READ ONLY` transaction: it stands once its work returned. */
  readOnly: boolean;
  result?: { value: T };
  session: ServerSession | null;
  transaction: TransactionId | null;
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

const ALIAS = /^[a-z][a-z_]*$/u;

const setting = (name: string, value: string | number) => `${localSetting(name, value)}::text`;

const lockCall = ({ key, mode }: ObjectKey) => {
  if (key < -(2n ** 63n) || key >= 2n ** 63n) {
    throw validationError("An object key must be a 64-bit integer.");
  }
  const lock = mode === "shared" ? "pg_advisory_xact_lock_shared" : "pg_advisory_xact_lock";
  return `${lock}((${key})::bigint)::text`;
};

/**
 * Takes an object's key later in a transaction (a delete, once its rows are locked): a statement
 * without parameters, its wait bounded by the lock timeout the first statement set.
 */
export const takeObjectKey = (key: ObjectKey): SqlQuery => ({
  params: [],
  text: `SELECT ${lockCall(key)} AS "object_key"`,
});

/**
 * Parameterless SQL for which of `functions` the role may not run (or that don't exist),
 * comma-separated (empty when it may run them all).
 */
export const missingFunctionsSql = (functions: readonly string[]) =>
  `array_to_string(ARRAY(SELECT fn FROM unnest(ARRAY[${functions.map((fn) => `'${fn}'`).join(", ")}]::text[]) AS fn WHERE NOT coalesce(has_function_privilege(to_regprocedure('pg_catalog.' || fn), 'EXECUTE'), false)), ', ')`;

/**
 * The functions an operation needs before it starts: a write refuses to start on a source
 * missing any of `WRITE_FUNCTIONS`, even one it wouldn't call itself, so every write of a source
 * works or none does; anything else that takes a key needs only to take it (a prove, shared:
 * `PROVE_FUNCTIONS`).
 */
const functionsNeeded = (opening: Opening): NeededFunctions => {
  if (opening.write) {
    return WRITE_FUNCTIONS;
  }
  if (!opening.objectKey) {
    return [];
  }
  return opening.objectKey.mode === "shared" ? PROVE_FUNCTIONS : ["pg_advisory_xact_lock(bigint)"];
};

/**
 * The first statement (see the module comment): no parameters. A write's reads the identity parts
 * the role can (`readable`).
 */
const openingStatement = (
  options: TransactionOptions,
  opening: Opening,
  readable: ReadableIdentity | null,
): SqlQuery => {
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
    ["pid", "pg_backend_pid()::text"],
    ["started", utcMicros("now()")],
  ];
  if (opening.objectKey) {
    columns.push(["object_key", lockCall(opening.objectKey)]);
  }
  if (opening.write && readable) {
    columns.push(
      ["s_durable", DURABLE_COMMIT_SQL],
      ["xid", "txid_current()::text"],
      ...identityColumns(readable),
    );
  }
  const needed = functionsNeeded(opening);
  if (needed.length > 0) {
    columns.push(["missing_functions", missingFunctionsSql(needed)]);
  }
  for (const [alias, expression] of Object.entries(opening.columns ?? {})) {
    if (!ALIAS.test(alias) || columns.some(([taken]) => taken === alias)) {
      throw validationError(`"${alias}" can't name a column of the first statement.`);
    }
    columns.push([alias, expression]);
  }
  return {
    params: [],
    text: `SELECT ${columns.map(([alias, expression]) => `${expression} AS "${alias}"`).join(",\n  ")}`,
  };
};

/** SQLSTATEs a refused or missing function raises. */
const REFUSED_FUNCTION_CODES: ReadonlySet<string> = new Set(["42501", "42883"]);

/**
 * A source that won't run functions record writes need (see `functionsNeeded`; `fn` names one, or
 * several comma-separated): FORBIDDEN, with the grant that fixes it.
 */
const refusedFunctionError = (fn: string, user: string, cause?: Error) =>
  new DataSourceError(
    "permission",
    `This database doesn't let the role ${user} run ${fn}, which record writes need: GRANT EXECUTE ON FUNCTION ${fn} TO ${user};`,
    { cause },
  );

/** The needed function a first statement's refusal names (all of them, when it names none). */
const refusedFunctionOf = (error: postgres.PostgresError, needed: NeededFunctions) =>
  needed.find((fn) =>
    new RegExp(`\\b${fn.slice(0, fn.indexOf("("))}\\b`, "u").test(error.message),
  ) ?? needed.join(", ");

/** A write whose COMMIT's outcome couldn't be learned (`outcome.ts`), and why (for logs). */
const outcomeUnknownError = (cause: unknown, why: string) =>
  new DataSourceError(
    "outcome_unknown",
    "The connection broke while the change was being saved, and whether it was saved couldn't be confirmed.",
    { cause: new Error(`The COMMIT's outcome is unknown: ${why}.`, { cause }) },
  );

/**
 * What a transaction that failed to finish becomes (see the module comment): the value of a work
 * whose COMMIT stood or resolved committed, else the error to throw. The session is ended on the
 * server when the client gave up on it or lost its connection.
 */
const afterFailure = async <T>(
  target: TransactionTarget,
  opening: Opening,
  state: TransactionState<T>,
  cause: unknown,
) => {
  const lost = state.abandoned || (cause instanceof Error && isConnectionFailure(cause));
  if (state.committing && state.result) {
    // The work returned: its COMMIT failed, or never answered.
    if (!opening.write) {
      if (lost && state.session) {
        await endSessionOn(target.side, state.session);
      }
      if (state.readOnly) {
        return state.result.value;
      }
    } else if (state.transaction && isAmbiguousCommitFailure(cause)) {
      const outcome = await resolveCommit(target.side, state.session, state.transaction);
      if (outcome.status === "committed") {
        return state.result.value;
      }
      throw outcome.status === "aborted"
        ? toDataSourceError(cause)
        : outcomeUnknownError(cause, outcome.why);
    }
  } else if (lost && state.session) {
    await endSessionOn(target.side, state.session);
  }
  const needed = functionsNeeded(opening);
  if (
    !state.opened &&
    needed.length > 0 &&
    cause instanceof postgres.PostgresError &&
    REFUSED_FUNCTION_CODES.has(cause.code)
  ) {
    throw refusedFunctionError(refusedFunctionOf(cause, needed), target.user, cause);
  }
  throw toDataSourceError(cause);
};

/** `runTransaction`, once, a write's opening reading the identity parts in `readable`. */
const transact = async <T>(
  target: TransactionTarget,
  options: TransactionOptions,
  opening: Opening,
  work: (scope: TransactionScope, opened: Opened) => Promise<T>,
  readable: ReadableIdentity | null,
) => {
  const first = openingStatement(options, opening, readable);
  const readOnly = options.accessMode === "read_only";
  const inflight = new Set<Cancellable>();
  const state: TransactionState<T> = {
    abandoned: false,
    committing: false,
    opened: false,
    readOnly,
    session: null,
    transaction: null,
  };

  const transaction = target.sql.begin(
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
      const [row = {}] = await scope.query(first);
      state.opened = true;
      state.session = sessionOf(row);
      if (row.missing_functions) {
        throw refusedFunctionError(row.missing_functions, target.user);
      }
      if (opening.write) {
        if (!isTransactionXid(row.xid)) {
          throw queryError("The database didn't report the write's transaction id.");
        }
        state.transaction = { identity: identityOf(row, endpointOf(target.side)), xid: row.xid };
      }
      const value = await work(scope, { row, transaction: state.transaction });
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
    return await afterFailure(target, opening, state, error);
  }
  if (!state.result) {
    throw queryError();
  }
  return state.result.value;
};

/**
 * Runs `work` in a transaction on `target` (see the module comment): `opening` says what its
 * first statement also does, and `work` gets what it read. Any failure (including a validation
 * error thrown by `work`) rolls the transaction back and surfaces as a `DataSourceError`, unless
 * `work` threw something else on purpose (rethrown by the caller's own bookkeeping).
 */
export const runTransaction = async <T>(
  target: TransactionTarget,
  options: TransactionOptions,
  opening: Opening,
  work: (scope: TransactionScope, opened: Opened) => Promise<T>,
) => {
  assertTimeout(options.statementTimeoutMs);
  if (!opening.write) {
    return await transact(target, options, opening, work, null);
  }
  try {
    return await withIdentity(target.sql, (readable) =>
      transact(target, options, opening, work, readable),
    );
  } catch (error) {
    // A transaction fails with a `DataSourceError` already; the identity probe with the driver's.
    throw toDataSourceError(error);
  }
};
