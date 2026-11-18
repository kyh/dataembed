import { ORPCError } from "@orpc/server";
import { DrizzleQueryError } from "drizzle-orm/errors";
import postgres from "postgres";

import { DataSourceError } from "../datasource/errors";
import { causesOf } from "../datasource/driver-error";
import { errorStatusOf } from "../error-status";

export const objectLogName = (object: { id: string; labelPlural: string }) =>
  `${object.labelPlural} (${object.id})`;

export interface WriteLogEntry {
  readonly id: string;
  kind: "comment" | "create" | "delete" | "import" | "update";
  object: string;
}

const describe = (error: Error) => {
  if (error instanceof ORPCError) {
    return `${error.code} (${errorStatusOf(error)})`;
  }

  if (error instanceof postgres.PostgresError) {
    return `PostgresError ${error.code}`;
  }

  if (error instanceof DrizzleQueryError) {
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
  const status = errorStatusOf(cause);

  if (status < 500) {
    return;
  }

  console.error(`[records] ${write.kind} of ${JSON.stringify(write.object)} failed (${status})`, {
    cause: causeOf(cause),
    kind: write.kind,
    object: write.object,
    writeId: write.id,
  });
};
