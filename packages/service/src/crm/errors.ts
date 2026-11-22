import type { RefusalData } from "@repo/contract/error-data";
import { ORPCError } from "@orpc/server";
import postgres from "postgres";
import type { z } from "zod";

import { SecretBoxError } from "../crypto/secret-box";
import type { DataSourceErrorCode } from "../postgres/errors";
import { connectionKindOf, DataSourceError } from "../postgres/errors";
import { causesOf } from "../postgres/driver-error";
import type { ConfigValue } from "./config-patch";

const UNIQUE_VIOLATION: ReadonlySet<string> = new Set(["23505"]);

export const badRequest = (message: string) => new ORPCError("BAD_REQUEST", { message });

export const notFound = (message: string) => new ORPCError("NOT_FOUND", { message });

export const forbidden = (message: string) => new ORPCError("FORBIDDEN", { message });

export const conflict = (message: string) => new ORPCError("CONFLICT", { message });

export const preconditionFailed = (message: string) =>
  new ORPCError("PRECONDITION_FAILED", { message });

const REFUSAL_ERRORS = { BAD_REQUEST: badRequest, CONFLICT: conflict, FORBIDDEN: forbidden };

/** Why a change is refused, as data: a read shows it before the write throws it. */
export interface Refusal {
  code: keyof typeof REFUSAL_ERRORS;
  reason: string;
}

export const refusalError = ({ code, reason }: Refusal) => REFUSAL_ERRORS[code](reason);

/** Its reason tells a client to read the names again. */
export const nameTaken = (message: string, cause?: unknown) =>
  new ORPCError("CONFLICT", {
    cause,
    data: { reason: "name-taken" } satisfies RefusalData,
    message,
  });

/** One was added or deleted since the caller read the list. */
export const listChanged = (message: string) =>
  new ORPCError("BAD_REQUEST", { data: { reason: "list-changed" } satisfies RefusalData, message });

export interface RefusedAttribute {
  id: string;
  label: string;
}

export const badValue = (attribute: RefusedAttribute, message: string) =>
  new ORPCError("BAD_REQUEST", { data: { attributeId: attribute.id }, message });

const warnedUnreadable = new Set<string>();

/** Once per stored row, and its issue paths only: a stored payload can quote customer values. */
export const warnUnreadableOnce = (scope: string, id: string, error: z.ZodError) => {
  const key = `${scope} ${id}`;

  if (warnedUnreadable.has(key)) {
    return;
  }

  warnedUnreadable.add(key);
  console.warn(
    `[${scope}] unreadable ${id}`,
    error.issues.map((issue) => issue.path.join(".")),
  );
};

export const firstIssueText = (error: z.ZodError) => {
  const [issue] = error.issues;
  const where = issue && issue.path.length > 0 ? `${issue.path.map(String).join(".")}: ` : "";

  return `${where}${issue?.message ?? "unexpected value"}`;
};

export const parseOrBadRequest = <TSchema extends z.ZodType>(
  schema: TSchema,
  value: ConfigValue,
  what: string,
) => {
  const parsed = schema.safeParse(value);

  if (!parsed.success) {
    throw badRequest(`Invalid ${what}: ${firstIssueText(parsed.error)}`);
  }

  return parsed.data;
};

type ClientErrorCode =
  | "BAD_GATEWAY"
  | "BAD_REQUEST"
  | "CONFLICT"
  | "FORBIDDEN"
  | "GATEWAY_TIMEOUT"
  | "NOT_FOUND"
  | "PRECONDITION_FAILED";

const CODE_BY_DATA_SOURCE_ERROR: Record<DataSourceErrorCode, ClientErrorCode> = {
  busy: "BAD_GATEWAY",
  commit_lost: "BAD_GATEWAY",
  conflict: "CONFLICT",
  connection: "BAD_GATEWAY",
  constraint: "BAD_REQUEST",
  not_found: "NOT_FOUND",
  permission: "FORBIDDEN",
  query: "BAD_GATEWAY",
  read_only: "FORBIDDEN",
  schema_mismatch: "PRECONDITION_FAILED",
  stale: "CONFLICT",
  timeout: "GATEWAY_TIMEOUT",
  unique_violation: "CONFLICT",
  validation: "BAD_REQUEST",
};

/**
 * The first Postgres error with one of `codes` in `cause`'s chain (raw, or wrapped as the `cause` of
 * another: drizzle's query error, a `DataSourceError`), or null.
 */
export const postgresErrorOf = (cause: unknown, codes: ReadonlySet<string>) =>
  causesOf(cause).find(
    (error): error is postgres.PostgresError =>
      error instanceof postgres.PostgresError && codes.has(error.code),
  ) ?? null;

export const uniqueViolationOf = (cause: unknown) => postgresErrorOf(cause, UNIQUE_VIOLATION);

export const isUniqueViolation = (cause: unknown) => uniqueViolationOf(cause) !== null;

export const databaseUnavailable = (cause: unknown) =>
  new ORPCError("SERVICE_UNAVAILABLE", {
    cause,
    message: "The database isn't available right now. Try again in a moment.",
  });

export type ColumnAttribute = (column: string) => RefusedAttribute | null;

/** Its reason tells a client to read the objects again. */
export const tableChanged = (message: string, cause?: unknown, attribute?: RefusedAttribute) =>
  new ORPCError("PRECONDITION_FAILED", {
    cause,
    data: { attributeId: attribute?.id, reason: "table-changed" } satisfies RefusalData,
    message,
  });

/**
 * A schema change's SQL committed, then setting it up failed. It stands and a
 * sync has started, so a client reads the objects again and never repeats it. The cause is logged,
 * never worded: it may itself say nothing changed.
 */
export const schemaRan = (message: string, cause: unknown) =>
  new ORPCError("PRECONDITION_FAILED", {
    cause,
    data: { reason: "schema-ran" } satisfies RefusalData,
    message,
  });

export const toClientError = (cause: unknown, attributeOf?: ColumnAttribute) => {
  if (cause instanceof DataSourceError) {
    const attribute = cause.column && attributeOf ? attributeOf(cause.column) : null;
    const message = attribute ? `${attribute.label}: ${cause.message}` : cause.message;

    if (cause.code === "schema_mismatch") {
      return tableChanged(message, cause, attribute ?? undefined);
    }

    if (connectionKindOf(cause) === "needs_password" && cause.code === "connection") {
      return new ORPCError("PRECONDITION_FAILED", {
        cause,
        data: { dataSource: cause.askingSourceId, reason: "needs-password" } satisfies RefusalData,
        message,
      });
    }

    if (connectionKindOf(cause) === "bridge_offline" && cause.code === "connection") {
      return new ORPCError("PRECONDITION_FAILED", {
        cause,
        data: { reason: "bridge-offline" } satisfies RefusalData,
        message,
      });
    }

    if (cause.code === "commit_lost") {
      return new ORPCError(CODE_BY_DATA_SOURCE_ERROR[cause.code], {
        cause,
        data: { reason: "may-have-saved" } satisfies RefusalData,
        message,
      });
    }

    return new ORPCError(CODE_BY_DATA_SOURCE_ERROR[cause.code], {
      cause,
      data: attribute ? { attributeId: attribute.id } : undefined,
      message,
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
