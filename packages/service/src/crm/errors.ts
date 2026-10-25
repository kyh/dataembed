/**
 * Errors the CRM services raise. Services throw `ORPCError`s directly — routers pass them through
 * and in-process callers (plugin runtime, copilot tools, MCP) get the same code and message the
 * API returns. Data-source failures are translated here; their messages are already user-safe.
 */
import { ORPCError } from "@orpc/server";
import postgres from "postgres";

import { SecretBoxError } from "../crypto/secret-box";
import type { DataSourceErrorCode } from "../datasource/errors";
import { DataSourceError } from "../datasource/errors";

const UNIQUE_VIOLATION = "23505";

export const badRequest = (message: string) => new ORPCError("BAD_REQUEST", { message });

export const notFound = (message: string) => new ORPCError("NOT_FOUND", { message });

export const forbidden = (message: string) => new ORPCError("FORBIDDEN", { message });

export const conflict = (message: string) => new ORPCError("CONFLICT", { message });

type ClientErrorCode =
  | "BAD_GATEWAY"
  | "BAD_REQUEST"
  | "CONFLICT"
  | "FORBIDDEN"
  | "GATEWAY_TIMEOUT"
  | "NOT_FOUND"
  | "PRECONDITION_FAILED";

const CODE_BY_DATA_SOURCE_ERROR: Record<DataSourceErrorCode, ClientErrorCode> = {
  connection: "BAD_GATEWAY",
  constraint: "BAD_REQUEST",
  not_found: "NOT_FOUND",
  permission: "FORBIDDEN",
  query: "BAD_GATEWAY",
  read_only: "FORBIDDEN",
  schema_mismatch: "PRECONDITION_FAILED",
  timeout: "GATEWAY_TIMEOUT",
  validation: "BAD_REQUEST",
};

/**
 * Whether a failure is a unique-constraint violation (SQLSTATE 23505): a postgres.js error, or one
 * wrapped as the `cause` of another (drizzle's query error, a `DataSourceError`).
 */
export const isUniqueViolation = (cause: unknown): boolean => {
  if (cause instanceof postgres.PostgresError) {
    return cause.code === UNIQUE_VIOLATION;
  }
  return cause instanceof Error && cause.cause !== cause && isUniqueViolation(cause.cause);
};

/**
 * Whether a failure means the data source couldn't be reached or didn't answer in time (a
 * `DataSourceError` with code `connection` or `timeout`, possibly wrapped as a `cause`), as
 * opposed to the source refusing the work.
 */
export const isSourceUnavailable = (cause: unknown): boolean => {
  if (cause instanceof DataSourceError) {
    return cause.code === "connection" || cause.code === "timeout";
  }
  return cause instanceof Error && cause.cause !== cause && isSourceUnavailable(cause.cause);
};

/** Names the attribute behind a column, for messages ("Amount: …"). */
export type ColumnLabeler = (column: string) => string | null;

/**
 * The client-facing form of a failure: data-source errors become the matching ORPC code with
 * their (safe) message, prefixed by the attribute label when the column is known; a secret that
 * no longer decrypts asks for the password again. Anything else is returned unchanged.
 */
export const toClientError = (cause: unknown, labelOf?: ColumnLabeler) => {
  if (cause instanceof DataSourceError) {
    const code =
      cause.code === "constraint" && isUniqueViolation(cause.cause)
        ? "CONFLICT"
        : CODE_BY_DATA_SOURCE_ERROR[cause.code];
    const label = cause.column && labelOf ? labelOf(cause.column) : null;
    return new ORPCError(code, {
      cause,
      message: label ? `${label}: ${cause.message}` : cause.message,
    });
  }
  if (cause instanceof SecretBoxError) {
    return new ORPCError("PRECONDITION_FAILED", {
      cause,
      message: "The stored password can't be read anymore. Enter it again in the data source.",
    });
  }
  return cause;
};

/** Runs data-source work, translating its failures with `toClientError`. */
export const withClientErrors = async <T>(
  work: () => Promise<T>,
  labelOf?: ColumnLabeler,
): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    throw toClientError(error, labelOf);
  }
};
