// A plugin refuses what its caller asked wrong with `ActionRefusalError`: a 400 in its words, theirs
// to fix. Any other `Error` it throws is a failure, logged and answered as a 500 under its name. Our
// database's errors carry the query and its parameters, so they become a fixed sentence.
import { firstLine } from "@repo/contract/text";
import { ActionRefusalError } from "@repo/plugin-sdk/server";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { toClientError } from "../crm/errors";
import { DeadlineError } from "../deadline";

const MAX_MESSAGE_CHARS = 500;

export const DATABASE_ERROR_MESSAGE = "A database error occurred. Try again.";

const DATABASE_ERROR_NAMES: ReadonlySet<string> = new Set(["DrizzleQueryError", "PostgresError"]);
const MAX_CAUSE_DEPTH = 8;

const failure = z.object({ message: z.string().default(""), name: z.string().default("Error") });

const isTimeout = (name: string) => name === "AbortError" || name === "TimeoutError";

/** Data-source errors never get here: they are translated into client errors first. */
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

export const pluginFailureMessage = (cause: unknown): string => {
  const client = toClientError(cause);
  if (client instanceof ORPCError) {
    return firstLine(client.message, MAX_MESSAGE_CHARS);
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
  if (isDatabaseError(cause)) {
    return DATABASE_ERROR_MESSAGE;
  }
  return firstLine(message, MAX_MESSAGE_CHARS) || "Unexpected error.";
};

export const toPluginClientError = (cause: unknown, pluginName: string) => {
  if (cause instanceof ActionRefusalError) {
    return new ORPCError("BAD_REQUEST", {
      cause,
      message: firstLine(cause.message, MAX_MESSAGE_CHARS),
    });
  }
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
  return new ORPCError("INTERNAL_SERVER_ERROR", { cause, message });
};
