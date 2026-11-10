// Every message is safe to show the workspace's people: raw driver errors (query text, parameters,
// network details) stay in `cause` for server logs.
import type { ConnectionErrorKind } from "@repo/contract/data-source/data-source-schema";

export type DataSourceErrorCode =
  | "conflict"
  /** A write whose COMMIT got no answer may have been saved (`lostCommitError`). */
  | "connection"
  | "constraint"
  /** Or it matched more than one row and was rolled back. */
  | "not_found"
  | "permission"
  | "query"
  | "read_only"
  /** A table, column or type our metadata names no longer exists: the object needs a sync. */
  | "schema_mismatch"
  | "stale"
  | "timeout"
  | "validation";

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
  readonly column: string | null;
  readonly conflict: IdConflict | null;
  readonly connectionKind: ConnectionErrorKind | null;
  readonly constraint: string | null;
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

export const lostCommitError = (kind: ConnectionErrorKind, cause?: Error) =>
  new DataSourceError(
    "connection",
    "Lost the connection to the database while saving: the change may have been saved. Check before trying again.",
    { cause, connectionKind: kind, mayHaveSaved: true },
  );

export const validationError = (message: string, column: string | null = null, cause?: Error) =>
  new DataSourceError("validation", message, { cause, column });

/** `what` names the number in the refusal: "Page size must be between 1 and 200." */
export const assertBetween = (value: number, min: number, max: number, what: string) => {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw validationError(`${what} must be between ${min} and ${max}.`);
  }
};

export const notFoundError = (message = "Record not found.") =>
  new DataSourceError("not_found", message);

export const staleError = (message: string, column: string) =>
  new DataSourceError("stale", message, { column });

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
