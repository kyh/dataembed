// A 4xx is the caller's to see and isn't logged; a 5xx always is, once, with the write's id (the one
// its error tells the caller) and no values, so an operator can match what a caller saw.
import { ORPCError } from "@orpc/server";
import { DrizzleQueryError } from "drizzle-orm/errors";
import postgres from "postgres";

import { DataSourceError } from "../datasource/errors";
import { causesOf } from "../datasource/driver-error";
import { ERROR_STATUS_MAP } from "../error-status";

export const objectLogName = (object: { id: string; labelPlural: string }) =>
  `${object.labelPlural} (${object.id})`;

export interface WriteLogEntry {
  readonly id: string;
  kind: "comment" | "create" | "delete" | "import" | "update";
  object: string;
}

const STATUS_BY_CODE = new Map<string, number>(Object.entries(ERROR_STATUS_MAP));

const statusOf = (cause: unknown) =>
  cause instanceof ORPCError ? (STATUS_BY_CODE.get(cause.code) ?? 500) : 500;

// Without values: an `ORPCError`'s message may name records, a database error's quote a value, and
// drizzle's is the query with its parameters.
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

export const causeOf = (cause: unknown) => {
  const chain = causesOf(cause).map(describe);
  return chain.length > 0 ? chain.join(" ← ") : "a value that isn't an error";
};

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
