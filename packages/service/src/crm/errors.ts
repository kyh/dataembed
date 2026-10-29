/**
 * Errors the CRM services raise. Services throw `ORPCError`s directly — routers pass them through
 * and in-process callers (plugin runtime, copilot tools, MCP) get the same code and message the
 * API returns. Data-source failures (their messages are already user-safe) are translated by
 * `toClientError`: for every procedure by the oRPC middleware (copilot tools and MCP call through
 * it), and in the services wherever plugins reach them (`ctx.records`, `ctx.objects`), since
 * plugins call the services directly. A stored data-source password that no longer decrypts is
 * translated where it is opened (`adapterForDataSource`).
 */
import { NAME_TAKEN_REASON } from "@repo/contract/error-data";
import { ORPCError } from "@orpc/server";
import postgres from "postgres";
import type { z } from "zod";

import { SecretBoxError } from "../crypto/secret-box";
import type { DataSourceErrorCode } from "../datasource/errors";
import { DataSourceError } from "../datasource/errors";
import { isConnectionFailure } from "../datasource/postgres/connect";
import { causesOf } from "../datasource/postgres/driver-error";
import type { ConfigValue } from "./config-patch";

const UNIQUE_VIOLATION = "23505";

export const badRequest = (message: string) => new ORPCError("BAD_REQUEST", { message });

export const notFound = (message: string) => new ORPCError("NOT_FOUND", { message });

export const forbidden = (message: string) => new ORPCError("FORBIDDEN", { message });

export const conflict = (message: string) => new ORPCError("CONFLICT", { message });

/**
 * The CONFLICT of a name or slug already taken (`data.reason`: `NAME_TAKEN_REASON`), which tells
 * a client to read the names again.
 */
export const nameTaken = (message: string, cause?: unknown) =>
  new ORPCError("CONFLICT", { cause, data: { reason: NAME_TAKEN_REASON }, message });

/** What an attribute refusal names: the attribute, by id (in `data`) and label (in the message). */
export interface RefusedAttribute {
  id: string;
  label: string;
}

/**
 * A BAD_REQUEST about one attribute's written value, naming it in `data.attributeId`
 * (`attributeErrorData`).
 */
export const badValue = (attribute: RefusedAttribute, message: string) =>
  new ORPCError("BAD_REQUEST", { data: { attributeId: attribute.id }, message });

/**
 * A validation failure's first issue, for messages: its path (unless it is the value itself) and
 * its message ("sorts.0.direction: …").
 */
export const firstIssueText = (error: z.ZodError) => {
  const [issue] = error.issues;
  const where = issue && issue.path.length > 0 ? `${issue.path.map(String).join(".")}: ` : "";
  return `${where}${issue?.message ?? "unexpected value"}`;
};

/**
 * `value` parsed with `schema`; BAD_REQUEST naming `what` and the first issue (`firstIssueText`)
 * otherwise ("Invalid view config: sorts.0.direction: …").
 */
export const parseOrBadRequest = <TSchema extends z.ZodType>(
  schema: TSchema,
  value: ConfigValue,
  what: string,
): z.output<TSchema> => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw badRequest(`Invalid ${what}: ${firstIssueText(parsed.error)}`);
  }
  return parsed.data;
};

/** For messages: the first `max` items, then how many more there are ("a, b, and 3 more"). */
export const listSome = (items: readonly string[], max: number) =>
  `${items.slice(0, max).join(", ")}${items.length > max ? `, and ${items.length - max} more` : ""}`;

type ClientErrorCode =
  | "BAD_GATEWAY"
  | "BAD_REQUEST"
  | "CONFLICT"
  | "FORBIDDEN"
  | "GATEWAY_TIMEOUT"
  | "NOT_FOUND"
  | "PRECONDITION_FAILED";

const CODE_BY_DATA_SOURCE_ERROR: Record<DataSourceErrorCode, ClientErrorCode> = {
  conflict: "CONFLICT",
  connection: "BAD_GATEWAY",
  constraint: "BAD_REQUEST",
  not_found: "NOT_FOUND",
  outcome_unknown: "BAD_GATEWAY",
  permission: "FORBIDDEN",
  query: "BAD_GATEWAY",
  read_only: "FORBIDDEN",
  schema_mismatch: "PRECONDITION_FAILED",
  timeout: "GATEWAY_TIMEOUT",
  validation: "BAD_REQUEST",
};

/**
 * The unique-constraint violation (SQLSTATE 23505) behind a failure, if that is what it is: a
 * postgres.js error, or one wrapped as the `cause` of another (drizzle's query error, a
 * `DataSourceError`).
 */
export const uniqueViolationOf = (cause: unknown) =>
  causesOf(cause).find(
    (error): error is postgres.PostgresError =>
      error instanceof postgres.PostgresError && error.code === UNIQUE_VIOLATION,
  ) ?? null;

/** Whether a failure is a unique-constraint violation (see `uniqueViolationOf`). */
export const isUniqueViolation = (cause: unknown) => uniqueViolationOf(cause) !== null;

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

/**
 * Our database (where managed data sources live too) refused or couldn't be reached (see
 * `isDatabaseUnavailable`): an outage, not a bad request or a bug.
 */
export const databaseUnavailable = (cause: unknown) =>
  new ORPCError("SERVICE_UNAVAILABLE", {
    cause,
    message: "The database isn't available right now. Try again in a moment.",
  });

/** The attribute behind a column, for refusals ("Amount: …", `data.attributeId`). */
export type ColumnAttribute = (column: string) => RefusedAttribute | null;

/**
 * The client-facing form of a failure: data-source errors become the matching ORPC code with
 * their (safe) message; when the column is known, prefixed by its attribute's label, with the
 * attribute's id in `data.attributeId` (`attributeErrorData`). A secret that no longer decrypts
 * asks for the password again. Anything else is returned unchanged.
 */
export const toClientError = (cause: unknown, attributeOf?: ColumnAttribute) => {
  if (cause instanceof DataSourceError) {
    const code =
      cause.code === "constraint" && isUniqueViolation(cause.cause)
        ? "CONFLICT"
        : CODE_BY_DATA_SOURCE_ERROR[cause.code];
    const attribute = cause.column && attributeOf ? attributeOf(cause.column) : null;
    return new ORPCError(code, {
      cause,
      data: attribute ? { attributeId: attribute.id } : undefined,
      message: attribute ? `${attribute.label}: ${cause.message}` : cause.message,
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
  attributeOf?: ColumnAttribute,
): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    throw toClientError(error, attributeOf);
  }
};
