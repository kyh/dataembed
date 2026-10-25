import { NoObjectGeneratedError } from "ai";
import { z } from "zod";

import type { AiConfig } from "../config";

/**
 * Messages a failed AI cell stores. A cell's error is shown to everyone who can see the grid,
 * and provider error text can echo request details (header names, key fragments, account ids),
 * so cells get one of these and the raw error goes to the server log.
 */
export const MODEL_ERROR_MESSAGES = {
  failed: "The model call failed. Try again.",
  rateLimited: "The model provider is rate limiting requests. Try again in a few minutes.",
  /** The AI Gateway's credentials are the deployment's (`AI_GATEWAY_API_KEY`), not a setting. */
  rejectedGatewayKey:
    "The AI Gateway rejected this deployment's credentials. Ask whoever runs dataembed to check AI_GATEWAY_API_KEY, or add your own Anthropic or OpenAI key in Settings → AI & agents.",
  rejectedKey: "The model provider rejected the API key. Check Settings → AI & agents.",
  timedOut: "The model took too long to answer.",
} as const;

const REJECTED_KEY_STATUSES = new Set([401, 403]);
const TIMEOUT_STATUSES = new Set([408, 504]);
const TIMEOUT_ERROR_NAMES = new Set(["AbortError", "TimeoutError"]);

/** What a failed call tells us: `APICallError` and the AI Gateway's errors carry a status. */
const callFailure = z.object({
  message: z.string().default(""),
  name: z.string().default("Error"),
  statusCode: z.number().int().optional(),
});
/** `RetryError` (after retries) keeps the last attempt's error, which explains the failure. */
const modelFailure = callFailure.extend({ lastError: z.unknown().optional() });

/**
 * The AI SDK replaces the AI Gateway's authentication error with one that has no status: a plain
 * `Error` named `GatewayAuthenticationError` in development, and in production a `GatewayError`
 * whose message starts "Unauthenticated".
 */
const isGatewayAuthFailure = (failure: { message: string; name: string }) =>
  failure.name === "GatewayAuthenticationError" ||
  (failure.name === "GatewayError" && failure.message.startsWith("Unauthenticated"));

/** The message a failed cell stores for a model call that threw `cause`. */
export const describeModelError = (cause: unknown, outputType: AiConfig["outputType"]): string => {
  if (NoObjectGeneratedError.isInstance(cause)) {
    return `The model's answer didn't fit the ${outputType} format. Run it again or make the prompt more specific.`;
  }
  const parsed = modelFailure.safeParse(cause);
  if (!parsed.success) {
    return MODEL_ERROR_MESSAGES.failed;
  }
  const lastAttempt = callFailure.safeParse(parsed.data.lastError);
  const failure = lastAttempt.success ? lastAttempt.data : parsed.data;
  const { name, statusCode } = failure;
  if (isGatewayAuthFailure(failure)) {
    return MODEL_ERROR_MESSAGES.rejectedGatewayKey;
  }
  if (statusCode !== undefined && REJECTED_KEY_STATUSES.has(statusCode)) {
    return name.startsWith("Gateway")
      ? MODEL_ERROR_MESSAGES.rejectedGatewayKey
      : MODEL_ERROR_MESSAGES.rejectedKey;
  }
  if (statusCode === 429) {
    return MODEL_ERROR_MESSAGES.rateLimited;
  }
  if (
    TIMEOUT_ERROR_NAMES.has(name) ||
    (statusCode !== undefined && TIMEOUT_STATUSES.has(statusCode))
  ) {
    return MODEL_ERROR_MESSAGES.timedOut;
  }
  return MODEL_ERROR_MESSAGES.failed;
};
