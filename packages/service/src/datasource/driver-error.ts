// Server messages, details and parameters never reach the message; only identifiers the workspace
// already knows (column and constraint names) do.
import type { ConnectionErrorKind } from "@repo/contract/data-source/data-source-schema";
import postgres from "postgres";

import {
  CONNECTION_ERROR_MESSAGES,
  connectionError,
  DataSourceError,
  permissionError,
  queryError,
  readOnlyError,
  schemaMismatchError,
  timeoutError,
  validationError,
} from "./errors";
import { connectionFailureOf, hasErrorCode } from "./connect";

type ServerErrorRule = (error: postgres.PostgresError) => DataSourceError;

interface ServerState {
  failure: ServerErrorRule;
  /** The server can't take anyone's work right now (`isDatabaseUnavailable`). */
  unavailable?: true;
}

const quoted = (name: string | undefined) => (name ? `"${name}"` : null);

const constraintError = (
  message: string,
  error: postgres.PostgresError,
  code: "constraint" | "unique_violation" = "constraint",
) => new DataSourceError({ code }, message, { cause: error, column: error.column_name ?? null });

const busy: ServerErrorRule = (error) =>
  new DataSourceError({ code: "busy" }, "The database was busy. Try again.", { cause: error });

const rejected: ServerErrorRule = (error) => queryError(undefined, error);

const unsupportedChange: ServerErrorRule = (error) =>
  queryError("This table or view does not support this change.", error);

const constraintViolation: ServerErrorRule = (error) =>
  constraintError(
    `A value violates the constraint ${quoted(error.constraint_name) ?? "on this table"}.`,
    error,
  );

const invalidValue =
  (message: string): ServerErrorRule =>
  (error) =>
    validationError(message, error.column_name ?? null, error);

const refused =
  (kind: ConnectionErrorKind): ServerErrorRule =>
  (error) =>
    connectionError(kind, undefined, error);

/** A session the server ended or wouldn't start, for no reason a person can act on. */
const disconnected: ServerErrorRule = (error) =>
  connectionError("unreachable", CONNECTION_ERROR_MESSAGES.unknown, error);

// "no pg_hba.conf entry … no encryption" is a TLS-mode problem, not bad credentials.
const unauthorized: ServerErrorRule = (error) =>
  connectionError(/\b(?:SSL|encryption)\b/u.test(error.message) ? "tls" : "auth", undefined, error);

// The server ends a session (FATAL) whose role may not connect to the database; a statement's
// (ERROR) is about what that statement touched. A pooler's own ErrorResponse (PgBouncer relaying a
// failed server login) carries the severity only in S (`severity_local`), not V.
const denied: ServerErrorRule = (error) =>
  error.severity === "FATAL" || error.severity_local === "FATAL"
    ? connectionError("permission", undefined, error)
    : permissionError(error);

/**
 * What each SQLSTATE is, the one place that says: a state by its five characters, else by its
 * class (the first two). One that is neither is a query the database rejected.
 */
const SERVER_STATES: ReadonlyMap<string, ServerState> = new Map<string, ServerState>([
  ["08", { failure: disconnected, unavailable: true }],
  ["0A000", { failure: unsupportedChange }],
  ["22", { failure: invalidValue("A value is not valid for its column.") }],
  ["22001", { failure: invalidValue("A value is too long for its column.") }],
  ["22003", { failure: invalidValue("A number is out of range for its column.") }],
  ["22007", { failure: invalidValue("A date or time value is invalid.") }],
  ["22008", { failure: invalidValue("A date or time value is out of range.") }],
  ["22P02", { failure: invalidValue("A value has the wrong format for its column.") }],
  [
    "23502",
    {
      failure: (error) =>
        constraintError(`${quoted(error.column_name) ?? "A column"} is required.`, error),
    },
  ],
  [
    "23503",
    {
      failure: (error) =>
        constraintError(
          "The referenced record does not exist, or other records still reference this one.",
          error,
        ),
    },
  ],
  [
    "23505",
    {
      failure: (error) =>
        constraintError(
          `Another record already has this value (${quoted(error.constraint_name) ?? "unique constraint"}).`,
          error,
          "unique_violation",
        ),
    },
  ],
  ["23514", { failure: constraintViolation }],
  ["23P01", { failure: constraintViolation }],
  ["25006", { failure: readOnlyError }],
  ["25P03", { failure: timeoutError }],
  ["28", { failure: unauthorized }],
  ["3D000", { failure: refused("database_not_found") }],
  ["40001", { failure: busy }],
  ["40P01", { failure: busy }],
  ["42501", { failure: denied }],
  ["42P01", { failure: schemaMismatchError }],
  ["42703", { failure: schemaMismatchError }],
  ["42704", { failure: schemaMismatchError }],
  ["53200", { failure: rejected, unavailable: true }],
  ["53300", { failure: disconnected, unavailable: true }],
  ["55000", { failure: unsupportedChange }],
  ["55P03", { failure: timeoutError }],
  ["57014", { failure: timeoutError }],
  ["57P01", { failure: disconnected, unavailable: true }],
  ["57P02", { failure: disconnected, unavailable: true }],
  ["57P03", { failure: refused("unreachable"), unavailable: true }],
]);

const stateOf = (error: postgres.PostgresError) =>
  SERVER_STATES.get(error.code) ?? SERVER_STATES.get(error.code.slice(0, 2));

const fromServerError = (error: postgres.PostgresError) =>
  (stateOf(error)?.failure ?? rejected)(error);

/** A server error that is about the connection, never about the statement it was sent. */
export const isConnectionState = (error: postgres.PostgresError) =>
  fromServerError(error).code === "connection";

export const causesOf = (cause: unknown) => {
  const chain: Error[] = [];
  for (let current = cause; current instanceof Error && chain.length < 10;) {
    chain.push(current);
    current = current.cause === current ? undefined : current.cause;
  }
  return chain;
};

export const isDatabaseUnavailable = (cause: unknown) =>
  causesOf(cause).some((error) =>
    error instanceof postgres.PostgresError
      ? stateOf(error)?.unavailable === true
      : connectionFailureOf(error) !== null,
  );

export const toDataSourceError = (cause: unknown) => {
  if (cause instanceof DataSourceError) {
    return cause;
  }
  if (cause instanceof postgres.PostgresError) {
    return fromServerError(cause);
  }
  if (!(cause instanceof Error)) {
    return queryError();
  }
  // postgres.js reports a client-side cancel (our deadline) as a generic 57014.
  if (hasErrorCode(cause) && cause.code === "57014") {
    return timeoutError(cause);
  }
  const kind = connectionFailureOf(cause);
  return kind === null ? queryError(undefined, cause) : connectionError(kind, undefined, cause);
};
