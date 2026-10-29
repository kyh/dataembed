/**
 * Why a model call failed: its kind (`classifyModelError`), and the words every surface shows for
 * it (`describeModelError`: an AI cell, a plugin's run log, the admin's AI settings, the copilot).
 * Provider errors carry raw response bodies and request details (header names, key fragments,
 * account ids), so people read a message chosen by the kind, never the error's own text.
 *
 * It tells errors apart by name, importing nothing from `ai`, so the copilot's client can take
 * its words without bundling the AI SDK.
 */
import { z } from "zod";

import { AI_SETTINGS_LOCATION, REJECTED_GATEWAY_CREDENTIALS } from "@repo/contract/ai/ai-schema";

export type ModelErrorKind =
  /** Anything else: `status` says more when there is one. */
  | "failed"
  /** The model's answer didn't fit the structured output asked for. */
  | "format"
  | "modelNotFound"
  /** No API key is configured for the provider. */
  | "noKey"
  | "rateLimited"
  /** The AI Gateway rejected the deployment's credentials (`AI_GATEWAY_API_KEY`), not a setting. */
  | "rejectedGatewayKey"
  | "rejectedKey"
  | "timedOut"
  /** A network failure before any answer (refused, reset, unknown host). */
  | "unreachable";

export interface ModelError {
  kind: ModelErrorKind;
  /**
   * The failing attempt's own message: raw provider text, for the server log or a workspace
   * admin, never for everyone who can read a cell or a run log.
   */
  message: string;
  /** Whether it came from a model call (the AI SDK or the AI Gateway), not another request. */
  model: boolean;
  status: number | undefined;
}

const REJECTED_KEY_STATUSES = new Set([401, 403]);
const TIMEOUT_STATUSES = new Set([408, 504]);
const TIMEOUT_ERROR_NAMES = new Set(["AbortError", "TimeoutError"]);
const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
]);

/** What a failed call tells us: HTTP errors and the AI SDK's call errors carry a status. */
const callFailure = z.object({
  cause: z.unknown().optional(),
  message: z.string().default(""),
  name: z.string().default("Error"),
  status: z.number().int().optional(),
  statusCode: z.number().int().optional(),
});
/** `RetryError` (after retries) keeps the last attempt's error, which explains the failure. */
const retriedFailure = callFailure.extend({ lastError: z.unknown().optional() });
/** A failed `fetch` names the network error in its cause (`{ code: "ECONNREFUSED" }`). */
const networkCause = z.object({ code: z.string() });

/**
 * The AI SDK replaces the AI Gateway's authentication error with one that has no status: a plain
 * `Error` named `GatewayAuthenticationError` in development, and in production a `GatewayError`
 * whose message starts "Unauthenticated".
 */
const isGatewayAuthFailure = ({ message, name }: { message: string; name: string }) =>
  name === "GatewayAuthenticationError" ||
  (name === "GatewayError" && message.startsWith("Unauthenticated"));

const kindOf = (
  failure: z.output<typeof callFailure>,
  status: number | undefined,
): ModelErrorKind => {
  const { name } = failure;
  if (isGatewayAuthFailure(failure)) {
    return "rejectedGatewayKey";
  }
  if (TIMEOUT_ERROR_NAMES.has(name) || (status !== undefined && TIMEOUT_STATUSES.has(status))) {
    return "timedOut";
  }
  if (name === "AI_LoadAPIKeyError") {
    return "noKey";
  }
  if (name === "AI_NoSuchModelError" || name.includes("ModelNotFound") || status === 404) {
    return "modelNotFound";
  }
  if (status !== undefined && REJECTED_KEY_STATUSES.has(status)) {
    return name.startsWith("Gateway") ? "rejectedGatewayKey" : "rejectedKey";
  }
  if (status === 429) {
    return "rateLimited";
  }
  const code = networkCause.safeParse(failure.cause).data?.code;
  if (status === undefined && code !== undefined && NETWORK_CODES.has(code)) {
    return "unreachable";
  }
  return "failed";
};

/** What kind of failure `cause` is, read from the last attempt when the call was retried. */
export const classifyModelError = (cause: unknown): ModelError => {
  const parsed = retriedFailure.safeParse(cause);
  if (!parsed.success) {
    return { kind: "failed", message: "", model: false, status: undefined };
  }
  const outer = parsed.data;
  const lastAttempt = callFailure.safeParse(outer.lastError);
  const failure = lastAttempt.success ? lastAttempt.data : outer;
  const status = failure.statusCode ?? failure.status;
  if (outer.name === "AI_NoObjectGeneratedError") {
    return { kind: "format", message: failure.message, model: true, status };
  }
  const kind = kindOf(failure, status);
  const model =
    kind === "rejectedGatewayKey" ||
    outer.name.startsWith("AI_") ||
    outer.name.startsWith("Gateway");
  return { kind, message: failure.message, model, status };
};

/** What each kind of failure tells a person: safe for anyone who can read a cell or a run log. */
export const MODEL_ERROR_MESSAGES = {
  failed: "The model call failed. Try again.",
  format: "The model's answer didn't fit the expected format. Try again.",
  modelNotFound: `The model isn't available from its provider. Check the model in ${AI_SETTINGS_LOCATION}.`,
  noKey: `No API key is configured for the model provider. Add one in ${AI_SETTINGS_LOCATION}.`,
  rateLimited: "The model provider is rate limiting requests. Try again in a few minutes.",
  /** The AI Gateway's credentials are the deployment's (`AI_GATEWAY_API_KEY`), not a setting. */
  rejectedGatewayKey: REJECTED_GATEWAY_CREDENTIALS,
  rejectedKey: `The model provider rejected the API key. Check it in ${AI_SETTINGS_LOCATION}.`,
  timedOut: "The model took too long to answer.",
  unreachable: "Couldn't reach the model provider. Try again.",
} as const satisfies Record<ModelErrorKind, string>;

/**
 * Why a model call that threw `cause` failed, in a sentence anyone may read: the message for its
 * kind, naming the status of a provider's own server error.
 */
export const describeModelError = (cause: unknown): string => {
  const { kind, status } = classifyModelError(cause);
  return kind === "failed" && status !== undefined && status >= 500
    ? `The model provider had an error (HTTP ${status}). Try again later.`
    : MODEL_ERROR_MESSAGES[kind];
};
