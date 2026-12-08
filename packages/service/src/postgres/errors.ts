import type { ConnectionErrorKind } from "@repo/contract/data-source/data-source-schema";

export type DataSourceErrorCode =
  | "busy"
  | "commit_lost"
  | "conflict"
  | "connection"
  | "constraint"
  | "not_found"
  | "permission"
  | "query"
  | "read_only"
  | "schema_mismatch"
  | "stale"
  | "timeout"
  | "unique_violation"
  | "validation";

/** The codes of a connection that failed, or was lost under a COMMIT. */
export type ConnectionCode = "commit_lost" | "connection";

/**
 * What failed. Only a failed connection says how (`connectionKind`), and it always does: no other
 * failure can carry one.
 */
type DataSourceFailure =
  | { code: ConnectionCode; connectionKind: ConnectionErrorKind }
  | { code: Exclude<DataSourceErrorCode, ConnectionCode> };

interface IdConflict {
  id: string;
  repeated: boolean;
}

interface DataSourceErrorDetails {
  /** The local source whose computer asked for its password; null for details not saved yet. */
  askingSourceId?: string | null;
  cause?: Error;
  column?: string | null;
  conflict?: IdConflict | null;
  missingRecordId?: string | null;
}

export class DataSourceError extends Error {
  readonly failure: DataSourceFailure;
  readonly column: string | null;
  readonly conflict: IdConflict | null;
  readonly missingRecordId: string | null;
  readonly askingSourceId: string | null;

  constructor(failure: DataSourceFailure, message: string, details: DataSourceErrorDetails = {}) {
    super(message, details.cause ? { cause: details.cause } : undefined);
    this.name = "DataSourceError";
    this.failure = failure;
    this.column = details.column ?? null;
    this.conflict = details.conflict ?? null;
    this.missingRecordId = details.missingRecordId ?? null;
    this.askingSourceId = details.askingSourceId ?? null;
  }

  get code() {
    return this.failure.code;
  }
}

/** How the connection failed, when that is what `cause` is: null for anything else. */
export const connectionKindOf = (cause: unknown) =>
  cause instanceof DataSourceError && "connectionKind" in cause.failure
    ? cause.failure.connectionKind
    : null;

export const CONNECTION_ERROR_MESSAGES: Record<ConnectionErrorKind, string> = {
  auth: "Authentication failed. Check the user name and password.",
  blocked_host:
    "This host resolves to a private or reserved network address, which data sources may not use.",
  bridge_offline: "Its bridge is offline. Start it on its computer.",
  needs_password:
    "Its computer has no password for this database: enter it, and it's kept on that computer alone.",
  database_not_found: "The database does not exist on this server.",
  ddl_rights:
    "This user can change the schema. Connect as a role with only SELECT, INSERT, UPDATE and DELETE on your tables.",
  permission:
    "This user isn't allowed to connect to this database: grant it CONNECT on the database.",
  timeout: "The connection timed out.",
  tls: "The TLS connection failed. Check that the server accepts TLS connections and that its certificate is valid for this host — for a server whose certificate comes from its own CA, add that CA certificate.",
  unknown: "Couldn't connect to the database.",
  unreachable:
    "Couldn't reach the database server. Check the host and port, and that it accepts connections from the internet.",
};

export const connectionError = (
  kind: ConnectionErrorKind,
  message = CONNECTION_ERROR_MESSAGES[kind],
  cause?: Error,
) => new DataSourceError({ code: "connection", connectionKind: kind }, message, { cause });

/** A local source's computer asked for its password, which a person gives it (`setPassword`). */
export const passwordAsked = (message: string, sourceId: string | null) =>
  new DataSourceError({ code: "connection", connectionKind: "needs_password" }, message, {
    askingSourceId: sourceId,
  });

export const lostCommitError = (kind: ConnectionErrorKind, cause?: Error) =>
  new DataSourceError(
    { code: "commit_lost", connectionKind: kind },
    "Lost the connection to the database while saving: the change may have been saved. Check before trying again.",
    { cause },
  );

export const validationError = (message: string, column: string | null = null, cause?: Error) =>
  new DataSourceError({ code: "validation" }, message, { cause, column });

/** `what` names the number in the refusal: "Page size must be between 1 and 200." */
export const assertBetween = (value: number, min: number, max: number, what: string) => {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw validationError(`${what} must be between ${min} and ${max}.`);
  }
};

export const notFoundError = (message: string) =>
  new DataSourceError({ code: "not_found" }, message);

export const missingRecordError = (recordId: string) =>
  new DataSourceError({ code: "not_found" }, `Record ${recordId} not found.`, {
    missingRecordId: recordId,
  });

export const staleError = (message: string, column: string) =>
  new DataSourceError({ code: "stale" }, message, { column });

export const conflictError = (conflict: IdConflict) =>
  new DataSourceError(
    { code: "conflict" },
    conflict.repeated
      ? `Two of the records name id ${conflict.id}.`
      : `A record with id ${conflict.id} already exists.`,
    { conflict },
  );

export const timeoutError = (cause?: Error) =>
  new DataSourceError({ code: "timeout" }, "The database took too long to respond.", { cause });

export const readOnlyError = (cause?: Error) =>
  new DataSourceError({ code: "read_only" }, "This data source is read-only.", { cause });

export const replicaError = (cause?: Error) =>
  new DataSourceError(
    { code: "read_only" },
    "This server is a replica, which only allows reads: connect the data source to its primary, or make it read-only.",
    { cause },
  );

export const permissionError = (cause?: Error) =>
  new DataSourceError({ code: "permission" }, "The database user is not allowed to do this.", {
    cause,
  });

export const schemaMismatchError = (cause?: Error) =>
  new DataSourceError(
    { code: "schema_mismatch" },
    "The table changed in its database, so its data source is being synced. Try again once the sync lands.",
    { cause },
  );

export const queryError = (message = "The database rejected the query.", cause?: Error) =>
  new DataSourceError({ code: "query" }, message, { cause });
