import { NoObjectGeneratedError } from "ai";
import { z } from "zod";

/**
 * User-safe words for what went wrong. The run log is read by every member of the workspace, and
 * a search or model provider's error text can echo request details (key fragments, account ids,
 * request URLs), so messages people read get a category derived from the status or the kind of
 * error, and the raw error goes to the server log through `warnRaw`.
 */

const REJECTED_KEY_STATUSES = new Set([401, 403]);
const TIMEOUT_STATUSES = new Set([408, 504]);
const TIMEOUT_ERROR_NAMES = new Set(["AbortError", "TimeoutError"]);
const MESSAGE_MAX_CHARS = 300;

/** Where a person fixes the workspace model's key. */
const MODEL_KEY_LOCATION = "Settings → AI & agents";
/** The AI Gateway's credentials belong to the deployment, not to a workspace's settings. */
const GATEWAY_KEY_FIX = "ask whoever runs dataembed to check AI_GATEWAY_API_KEY";

export const MODEL_FAILURES = {
  failed: "the model call failed",
  format: "the model's answer didn't fit the expected format",
  rateLimited: "the model provider is rate limiting requests",
  rejectedGatewayKey: `the AI Gateway rejected this deployment's credentials — ${GATEWAY_KEY_FIX}, or add your own Anthropic or OpenAI key in ${MODEL_KEY_LOCATION}`,
  rejectedKey: `the model provider rejected the API key — check ${MODEL_KEY_LOCATION}`,
  timedOut: "the model took too long",
} as const;

/** The gateway search provider's words for rejected credentials (see `SearchProvider`). */
export const GATEWAY_SEARCH_REJECTED = `AI Gateway rejected this deployment's credentials — ${GATEWAY_KEY_FIX}`;

export const UNEXPECTED_FAILURE = "unexpected error";

/** What a failed call tells us: HTTP errors and the AI SDK's call errors carry a status. */
const callFailure = z.object({
  message: z.string().default(""),
  name: z.string().default("Error"),
  status: z.number().int().optional(),
  statusCode: z.number().int().optional(),
});
/** `RetryError` (after retries) keeps the last attempt's error, which explains the failure. */
const retriedFailure = callFailure.extend({ lastError: z.unknown().optional() });

/** Errors from the app's own services (`ORPCError`): their messages are written for people. */
const serviceError = z.object({
  code: z.string(),
  defined: z.boolean(),
  message: z.string(),
  name: z.literal("ORPCError"),
});

type FailureKind = "failed" | "rateLimited" | "rejectedGatewayKey" | "rejectedKey" | "timedOut";

interface Classified {
  kind: FailureKind;
  /** Whether the error came from a model call (the AI SDK or the AI Gateway). */
  model: boolean;
  status: number | undefined;
}

/**
 * The AI SDK replaces the AI Gateway's authentication error with one that has no status: a plain
 * `Error` named `GatewayAuthenticationError` in development, and in production a `GatewayError`
 * whose message starts "Unauthenticated".
 */
const isGatewayAuthFailure = (failure: { message: string; name: string }) =>
  failure.name === "GatewayAuthenticationError" ||
  (failure.name === "GatewayError" && failure.message.startsWith("Unauthenticated"));

const classify = (cause: unknown): Classified => {
  const parsed = retriedFailure.safeParse(cause);
  if (!parsed.success) {
    return { kind: "failed", model: false, status: undefined };
  }
  const lastAttempt = callFailure.safeParse(parsed.data.lastError);
  const failure = lastAttempt.success ? lastAttempt.data : parsed.data;
  const { name, status: httpStatus, statusCode } = failure;
  const status = statusCode ?? httpStatus;
  const model = parsed.data.name.startsWith("AI_") || parsed.data.name.startsWith("Gateway");
  if (isGatewayAuthFailure(failure)) {
    return { kind: "rejectedGatewayKey", model: true, status };
  }
  if (status !== undefined && REJECTED_KEY_STATUSES.has(status)) {
    return {
      kind: name.startsWith("Gateway") ? "rejectedGatewayKey" : "rejectedKey",
      model,
      status,
    };
  }
  if (status === 429) {
    return { kind: "rateLimited", model, status };
  }
  if (TIMEOUT_ERROR_NAMES.has(name) || (status !== undefined && TIMEOUT_STATUSES.has(status))) {
    return { kind: "timedOut", model, status };
  }
  return { kind: "failed", model, status };
};

/** Why a model call failed, in safe words ("the model took too long"). */
export const describeModelError = (cause: unknown): string => {
  if (NoObjectGeneratedError.isInstance(cause)) {
    return MODEL_FAILURES.format;
  }
  return MODEL_FAILURES[classify(cause).kind];
};

/** Why one search provider failed, named after it ("Exa rate-limited the search"). */
export const describeProviderError = (
  provider: { label: string; rejectedKey: string },
  cause: unknown,
): string => {
  const { label } = provider;
  const { kind, status } = classify(cause);
  switch (kind) {
    case "rejectedGatewayKey":
    case "rejectedKey": {
      return provider.rejectedKey;
    }
    case "rateLimited": {
      return `${label} rate-limited the search`;
    }
    case "timedOut": {
      return `${label} timed out`;
    }
    default: {
      return status === undefined ? `${label} failed` : `${label} failed (HTTP ${status})`;
    }
  }
};

const firstLine = (text: string) => {
  const [line = ""] = text.trim().split("\n");
  return line.length > MESSAGE_MAX_CHARS ? `${line.slice(0, MESSAGE_MAX_CHARS - 1)}…` : line;
};

/**
 * Why turning a search result into a record failed: the app's own message for a refused read or
 * write (a value that doesn't fit the field), the category of a failed model call, or "unexpected
 * error" for anything else.
 */
export const describeCandidateError = (cause: unknown): string => {
  const service = serviceError.safeParse(cause);
  if (service.success && service.data.message.trim()) {
    return firstLine(service.data.message);
  }
  if (NoObjectGeneratedError.isInstance(cause)) {
    return MODEL_FAILURES.format;
  }
  const { kind, model } = classify(cause);
  if (model || kind === "timedOut") {
    return MODEL_FAILURES[kind];
  }
  return UNEXPECTED_FAILURE;
};

/** The raw error behind a safe message, for the server log only. */
export const warnRaw = (context: string, cause: unknown): void => {
  console.warn(`[plugin:web-search] ${context}`, cause);
};
