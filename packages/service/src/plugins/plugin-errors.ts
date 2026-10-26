/**
 * Plugin failures in safe words. Errors from the services a plugin calls are already
 * client-facing (`ORPCError`); plugins throw plain `Error`s whose messages are written for users
 * (the SDK's convention); model-provider errors are reduced to their kind and status; errors from
 * our own database (whose messages carry the query and its parameters) become a fixed sentence.
 * Anything longer than a line is cut, and the full error is logged server-side by the caller.
 */
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { describeModelError } from "../ai/model-errors";
import { toClientError } from "../crm/errors";
import { DeadlineError } from "./deadline";

const MAX_MESSAGE_CHARS = 500;

/** What a failure of our own database reads as: its own message can carry SQL and parameters. */
export const DATABASE_ERROR_MESSAGE = "A database error occurred. Try again.";

/** Error names of our database driver and query builder. */
const DATABASE_ERROR_NAMES: ReadonlySet<string> = new Set(["DrizzleQueryError", "PostgresError"]);
/** How deep a `cause` chain is followed. */
const MAX_CAUSE_DEPTH = 8;

/** Error codes that mean "this will fail the same way again": retrying is pointless. */
const PERMANENT_CODES = new Set([
  "BAD_REQUEST",
  "FORBIDDEN",
  "NOT_FOUND",
  "PRECONDITION_FAILED",
  "UNAUTHORIZED",
]);

const failure = z.object({ message: z.string().default(""), name: z.string().default("Error") });

const firstLine = (text: string) => {
  const [line = ""] = text.trim().split("\n");
  return line.length > MAX_MESSAGE_CHARS ? `${line.slice(0, MAX_MESSAGE_CHARS - 1)}…` : line;
};

const isTimeout = (name: string) => name === "AbortError" || name === "TimeoutError";

const isModelError = (name: string) => name.startsWith("AI_") || name.startsWith("Gateway");

/**
 * Whether a failure, or one in its `cause` chain, came from the database driver or query
 * builder (by name, or drizzle's `Failed query:` message). Data-source errors never get here:
 * they are translated into client errors first.
 */
const isDatabaseError = (cause: unknown, depth = 0): boolean => {
  if (depth > MAX_CAUSE_DEPTH) {
    return false;
  }
  const parsed = failure.safeParse(cause);
  if (
    parsed.success &&
    (DATABASE_ERROR_NAMES.has(parsed.data.name) || parsed.data.message.startsWith("Failed query:"))
  ) {
    return true;
  }
  return cause instanceof Error && cause.cause !== cause && isDatabaseError(cause.cause, depth + 1);
};

/** A one-line, user-safe description of why plugin code failed. */
export const pluginFailureMessage = (cause: unknown): string => {
  const client = toClientError(cause);
  if (client instanceof ORPCError) {
    return firstLine(client.message);
  }
  if (cause instanceof z.ZodError) {
    return "The plugin produced invalid data.";
  }
  const parsed = failure.safeParse(client);
  if (!parsed.success) {
    return "Unexpected error.";
  }
  const { message, name } = parsed.data;
  if (cause instanceof DeadlineError) {
    return message;
  }
  if (isTimeout(name)) {
    return "It took too long and was stopped.";
  }
  if (isModelError(name)) {
    return describeModelError(cause);
  }
  // Not permanent (see `isPermanentFailure`): a run retries it.
  if (isDatabaseError(cause)) {
    return DATABASE_ERROR_MESSAGE;
  }
  return firstLine(message) || "Unexpected error.";
};

/** True when the failure is deterministic (bad input, missing access): don't retry it. */
export const isPermanentFailure = (cause: unknown) => {
  const client = toClientError(cause);
  return client instanceof ORPCError && PERMANENT_CODES.has(client.code);
};

/** The error an API caller gets when plugin code fails. */
export const toPluginClientError = (cause: unknown, pluginName: string) => {
  const client = toClientError(cause);
  if (client instanceof ORPCError) {
    return client;
  }
  console.error(`[plugins] ${pluginName} failed`, cause);
  const message = `${pluginName}: ${pluginFailureMessage(cause)}`;
  const parsed = failure.safeParse(client);
  const name = parsed.success ? parsed.data.name : "Error";
  if (cause instanceof DeadlineError || isTimeout(name)) {
    return new ORPCError("GATEWAY_TIMEOUT", { cause, message });
  }
  if (isModelError(name)) {
    return new ORPCError("BAD_GATEWAY", { cause, message });
  }
  return new ORPCError("INTERNAL_SERVER_ERROR", { cause, message });
};
