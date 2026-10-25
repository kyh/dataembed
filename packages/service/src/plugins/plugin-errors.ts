/**
 * Plugin failures in safe words. Errors from the services a plugin calls are already
 * client-facing (`ORPCError`); plugins throw plain `Error`s whose messages are written for users
 * (the SDK's convention); model-provider errors are reduced to their kind and status. Anything
 * longer than a line is cut, and the full error is logged server-side by the caller.
 */
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { describeModelError } from "../ai/model-errors";
import { toClientError } from "../crm/errors";
import { DeadlineError } from "./deadline";

const MAX_MESSAGE_CHARS = 500;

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
