/**
 * Typed failures of the data-source layer. Every message is safe to show the workspace user:
 * raw driver errors (which can carry query text, parameters or network details) stay in `cause`
 * for server logs and never become a message. One class with a `code` keeps `instanceof` checks
 * simple; the factories below are how errors are made.
 */
import type { ConnectionErrorKind } from "@repo/contract/data-source/data-source-schema";

export type DataSourceErrorCode =
  /** A create named the id of a record that already exists. */
  | "conflict"
  /**
   * Could not connect, or the connection broke (`connectionKind` says why); a write whose COMMIT
   * got no answer may have been saved (`lostCommitError`).
   */
  | "connection"
  /** A unique, foreign-key, not-null or check constraint rejected a write. */
  | "constraint"
  /** The record to update does not exist (or matched more than one row and was rolled back). */
  | "not_found"
  /** The database role lacks a privilege for this operation. */
  | "permission"
  /** Any other database failure. */
  | "query"
  /** A write against a read-only source, transaction or replica. */
  | "read_only"
  /** A table, column or type our metadata names no longer exists: the object needs a sync. */
  | "schema_mismatch"
  /** The statement, lock wait or client-side deadline ran out. */
  | "timeout"
  /**
   * Our own database (behind the workspace database) couldn't be reached or refused to serve:
   * an outage, not the source rejecting the operation.
   */
  | "unavailable"
  /** A value, filter, cursor or record id is not acceptable (`column` names the culprit). */
  | "validation";

/** The id a create named that is taken: by a record (`repeated: false`), or by another of its rows. */
interface IdConflict {
  id: string;
  repeated: boolean;
}

interface DataSourceErrorDetails {
  cause?: Error;
  column?: string | null;
  conflict?: IdConflict | null;
  connectionKind?: ConnectionErrorKind | null;
  constraint?: string | null;
  mayHaveSaved?: boolean;
}

export class DataSourceError extends Error {
  readonly code: DataSourceErrorCode;
  /** The column a validation or constraint error is about, when known. */
  readonly column: string | null;
  /** Set for `code: "conflict"`. */
  readonly conflict: IdConflict | null;
  /** Set for `code: "connection"`. */
  readonly connectionKind: ConnectionErrorKind | null;
  /** The violated constraint's name, for `code: "constraint"`. */
  readonly constraint: string | null;
  /** A write whose COMMIT got no answer: it may have been saved (`lostCommitError`). */
  readonly mayHaveSaved: boolean;

  constructor(code: DataSourceErrorCode, message: string, details: DataSourceErrorDetails = {}) {
    super(message, details.cause ? { cause: details.cause } : undefined);
    this.name = "DataSourceError";
    this.code = code;
    this.column = details.column ?? null;
    this.conflict = details.conflict ?? null;
    this.connectionKind = details.connectionKind ?? null;
    this.constraint = details.constraint ?? null;
    this.mayHaveSaved = details.mayHaveSaved ?? false;
  }
}

export const connectionError = (kind: ConnectionErrorKind, message: string, cause?: Error) =>
  new DataSourceError("connection", message, { cause, connectionKind: kind });

/** A write whose COMMIT got no answer (the connection broke, or it ran out of time, on the way). */
export const lostCommitError = (kind: ConnectionErrorKind, cause?: Error) =>
  new DataSourceError(
    "connection",
    "Lost the connection to the database while saving: the change may have been saved. Check before trying again.",
    { cause, connectionKind: kind, mayHaveSaved: true },
  );

export const validationError = (message: string, column: string | null = null, cause?: Error) =>
  new DataSourceError("validation", message, { cause, column });

export const notFoundError = (message = "Record not found.") =>
  new DataSourceError("not_found", message);

export const conflictError = (conflict: IdConflict) =>
  new DataSourceError(
    "conflict",
    conflict.repeated
      ? `Two of the records name id ${conflict.id}.`
      : `A record with id ${conflict.id} already exists.`,
    { conflict },
  );

export const timeoutError = (cause?: Error) =>
  new DataSourceError("timeout", "The database took too long to respond.", { cause });

export const unavailableError = (cause?: Error) =>
  new DataSourceError(
    "unavailable",
    "The database isn't available right now. Try again in a moment.",
    { cause },
  );

export const readOnlyError = (cause?: Error) =>
  new DataSourceError("read_only", "This data source is read-only.", { cause });

export const permissionError = (cause?: Error) =>
  new DataSourceError("permission", "The database user is not allowed to do this.", { cause });

export const schemaMismatchError = (cause?: Error) =>
  new DataSourceError(
    "schema_mismatch",
    "The table no longer matches its saved definition. Sync the data source.",
    { cause },
  );

export const queryError = (message = "The database rejected the query.", cause?: Error) =>
  new DataSourceError("query", message, { cause });
