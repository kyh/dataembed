/**
 * Maps whatever postgres.js (or the network) threw into a `DataSourceError` with a user-safe
 * message. Server messages, details and parameters are never copied into the message; only
 * identifiers the workspace already knows (column and constraint names) are.
 */
import postgres from "postgres";

import {
  connectionError,
  DataSourceError,
  permissionError,
  queryError,
  readOnlyError,
  schemaMismatchError,
  timeoutError,
  validationError,
} from "../errors";
import { classifyConnectionError, hasErrorCode, isConnectionFailure } from "./connect";

type ServerErrorRule = (error: postgres.PostgresError) => DataSourceError;

const quoted = (name: string | undefined) => (name ? `"${name}"` : null);

const constraintError = (message: string, error: postgres.PostgresError) =>
  new DataSourceError("constraint", message, {
    cause: error,
    column: error.column_name ?? null,
    constraint: error.constraint_name ?? null,
  });

const busy: ServerErrorRule = (error) => queryError("The database was busy. Try again.", error);

const unsupportedChange: ServerErrorRule = (error) =>
  queryError("This table or view does not support this change.", error);

const constraintViolation: ServerErrorRule = (error) =>
  constraintError(
    `A value violates the constraint ${quoted(error.constraint_name) ?? "on this table"}.`,
    error,
  );

/** Rules by exact SQLSTATE. */
const SERVER_ERROR_RULES: ReadonlyMap<string, ServerErrorRule> = new Map<string, ServerErrorRule>([
  ["0A000", unsupportedChange],
  [
    "23502",
    (error) => constraintError(`${quoted(error.column_name) ?? "A column"} is required.`, error),
  ],
  [
    "23503",
    (error) =>
      constraintError(
        "The referenced record does not exist, or other records still reference this one.",
        error,
      ),
  ],
  [
    "23505",
    (error) =>
      constraintError(
        `Another record already has this value (${quoted(error.constraint_name) ?? "unique constraint"}).`,
        error,
      ),
  ],
  ["23514", constraintViolation],
  ["23P01", constraintViolation],
  ["25006", readOnlyError],
  ["25P03", timeoutError],
  ["40001", busy],
  ["40P01", busy],
  ["42501", permissionError],
  ["42P01", schemaMismatchError],
  ["42703", schemaMismatchError],
  ["42704", schemaMismatchError],
  ["55000", unsupportedChange],
  ["55P03", timeoutError],
  ["57014", timeoutError],
]);

const DATA_EXCEPTION_MESSAGES: ReadonlyMap<string, string> = new Map([
  ["22001", "A value is too long for its column."],
  ["22003", "A number is out of range for its column."],
  ["22007", "A date or time value is invalid."],
  ["22008", "A date or time value is out of range."],
  ["22P02", "A value has the wrong format for its column."],
]);

/**
 * SQLSTATEs (beyond classes 08 and 28) of a server that won't serve the session: its database
 * gone, out of connections, shutting down or starting up.
 */
const CONNECTION_REFUSALS: ReadonlySet<string> = new Set([
  "3D000",
  "53300",
  "57P01",
  "57P02",
  "57P03",
]);

const isConnectionState = (code: string) =>
  code.startsWith("08") || code.startsWith("28") || CONNECTION_REFUSALS.has(code);

const fromServerError = (error: postgres.PostgresError) => {
  const rule = SERVER_ERROR_RULES.get(error.code);
  if (rule) {
    return rule(error);
  }
  if (error.code.startsWith("22")) {
    return validationError(
      DATA_EXCEPTION_MESSAGES.get(error.code) ?? "A value is not valid for its column.",
      error.column_name ?? null,
      error,
    );
  }
  if (isConnectionState(error.code)) {
    const { kind, message } = classifyConnectionError(error);
    return connectionError(kind === "unknown" ? "unreachable" : kind, message, error);
  }
  return queryError(undefined, error);
};

/**
 * A failure and the errors it wraps (`cause`: a `DataSourceError` wraps the driver's or the
 * network's, drizzle the driver's), outermost first, at most 10.
 */
export const causesOf = (cause: unknown) => {
  const chain: Error[] = [];
  for (let current = cause; current instanceof Error && chain.length < 10;) {
    chain.push(current);
    current = current.cause === current ? undefined : current.cause;
  }
  return chain;
};

/** SQLSTATEs of a server that refuses or ends sessions: out of resources, shutting down. */
const UNAVAILABLE_SQLSTATES: ReadonlySet<string> = new Set([
  "53200",
  "53300",
  "57P01",
  "57P02",
  "57P03",
]);

/**
 * Whether a failure means a database couldn't be reached or refused to serve (a connection
 * refused, reset or timed out, its host not found; the server out of memory or connections,
 * shutting down or starting up; a connection exception), as opposed to a query it rejected.
 */
export const isDatabaseUnavailable = (cause: unknown) =>
  causesOf(cause).some((error) =>
    error instanceof postgres.PostgresError
      ? error.code.startsWith("08") || UNAVAILABLE_SQLSTATES.has(error.code)
      : isConnectionFailure(error),
  );

/** The first server error (a postgres.js `PostgresError`) in a failure's chain (`causesOf`). */
export const postgresErrorIn = (cause: unknown) =>
  causesOf(cause).find(
    (error): error is postgres.PostgresError => error instanceof postgres.PostgresError,
  );

/** Normalizes any failure from a data-source operation. */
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
  if (isConnectionFailure(cause)) {
    const { kind, message } = classifyConnectionError(cause);
    return connectionError(kind, message, cause);
  }
  return queryError(undefined, cause);
};
