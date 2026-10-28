/**
 * The server log line of a record write that failed on our side or a database's: once per write,
 * with its id (the one its intent and events carry, `record_event.write_id`), kind, object and
 * cause, and no values (`causeOf`). A write the caller's request got refused (a 4xx: a bad value,
 * a missing record, a conflict) is the caller's to see and isn't logged; a 5xx (a timeout, a
 * database that couldn't be reached or refused, a COMMIT whose outcome couldn't be confirmed, a
 * bug) always is, so an operator can match the error a caller saw to what happened.
 */
import { RECORD_WRITE_ERROR_STATUS } from "@repo/contract/record/record-schema";
import { COMMON_ERROR_STATUS_MAP, ORPCError } from "@orpc/server";
import { DrizzleQueryError } from "drizzle-orm/errors";
import postgres from "postgres";

import { DataSourceError } from "../datasource/errors";
import { causesOf } from "../datasource/postgres/driver-error";

/** How logs name an object: `<label> (<id>)`, e.g. `People (<object id>)`. */
export const objectLogName = (object: { id: string; labelPlural: string }) =>
  `${object.labelPlural} (${object.id})`;

/** What a write's log line names. */
export interface WriteLogEntry {
  /** The write's id: its intent and events carry it. */
  readonly id: string;
  kind: "comment" | "create" | "delete" | "set cells" | "update";
  /** The object: as the caller named it until it was opened, then `objectLogName`'s. */
  object: string;
}

/** What each error code answers with over HTTP, as the routes map them (unknown codes: 500). */
const STATUS_BY_CODE = new Map<string, number>(
  Object.entries({ ...COMMON_ERROR_STATUS_MAP, ...RECORD_WRITE_ERROR_STATUS }),
);

/** The HTTP status a failure answers with. */
const statusOf = (cause: unknown) =>
  cause instanceof ORPCError ? (STATUS_BY_CODE.get(cause.code) ?? 500) : 500;

/**
 * One error of a cause chain, without values: the code of an `ORPCError` (its message may name
 * records), a database error's SQLSTATE (its message may quote a value), a failed query's name
 * alone (drizzle's message is the query with its parameters), our own errors' messages (they
 * name none), and any other error's name and message (a connection's: refused, reset, timed out,
 * with its address).
 */
const describe = (error: Error) => {
  if (error instanceof ORPCError) {
    return `${error.code} (${statusOf(error)})`;
  }
  if (error instanceof postgres.PostgresError) {
    return `PostgresError ${error.code}`;
  }
  if (error instanceof DrizzleQueryError) {
    // Its message is the query and its parameters: values.
    return "DrizzleQueryError";
  }
  if (error instanceof DataSourceError) {
    return `DataSourceError ${error.code}: ${error.message}`;
  }
  return `${error.name}: ${error.message}`;
};

/** A failure and what it wraps (`causesOf`), described one by one (see `describe`). */
export const causeOf = (cause: unknown) => {
  const chain = causesOf(cause).map(describe);
  return chain.length > 0 ? chain.join(" ← ") : "a value that isn't an error";
};

/** Logs the failure (`cause`) of `write` when it is a 5xx (see the module comment). */
export const logWriteFailure = (write: WriteLogEntry, cause: unknown) => {
  const status = statusOf(cause);
  if (status < 500) {
    return;
  }
  // The object as JSON: before it was opened, it is the caller's text (a newline in it can't
  // start a log line of its own).
  console.error(`[records] ${write.kind} of ${JSON.stringify(write.object)} failed (${status})`, {
    cause: causeOf(cause),
    kind: write.kind,
    object: write.object,
    writeId: write.id,
  });
};
