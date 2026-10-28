import type { ModelErrorKind } from "@repo/plugin-sdk/model-error";
import { classifyModelError } from "@repo/plugin-sdk/model-error";
import { z } from "zod";

/**
 * User-safe words for what went wrong. The run log is read by every member of the workspace, and
 * a search or model provider's error text can echo request details (key fragments, account ids,
 * request URLs), so messages people read get a category derived from the status or the kind of
 * error, and the raw error goes to the server log through `warnRaw`.
 */

/** Where a person fixes the workspace model's key. */
const MODEL_KEY_LOCATION = "Settings → AI & agents";
/** The AI Gateway's credentials belong to the deployment, not to a workspace's settings. */
const GATEWAY_KEY_FIX = "ask whoever runs dataembed to check AI_GATEWAY_API_KEY";

export const MODEL_FAILURES = {
  failed: "the model call failed",
  format: "the model's answer didn't fit the expected format",
  modelNotFound: `the model isn't available from its provider — check ${MODEL_KEY_LOCATION}`,
  noKey: `no API key is configured for the model provider — add one in ${MODEL_KEY_LOCATION}`,
  rateLimited: "the model provider is rate limiting requests",
  rejectedGatewayKey: `the AI Gateway rejected this deployment's credentials — ${GATEWAY_KEY_FIX}, or add your own Anthropic or OpenAI key in ${MODEL_KEY_LOCATION}`,
  rejectedKey: `the model provider rejected the API key — check ${MODEL_KEY_LOCATION}`,
  timedOut: "the model took too long",
  unreachable: "couldn't reach the model provider",
} as const satisfies Record<ModelErrorKind, string>;

/** The gateway search provider's words for rejected credentials (see `SearchProvider`). */
export const GATEWAY_SEARCH_REJECTED = `AI Gateway rejected this deployment's credentials — ${GATEWAY_KEY_FIX}`;

export const UNEXPECTED_FAILURE = "unexpected error";

/** Errors from the app's own services (`ORPCError`): their messages are written for people. */
const serviceError = z.object({
  code: z.string(),
  defined: z.boolean(),
  message: z.string(),
  name: z.literal("ORPCError"),
});

/** Why a model call failed, in safe words ("the model took too long"). */
export const describeModelError = (cause: unknown): string =>
  MODEL_FAILURES[classifyModelError(cause).kind];

/** Why one search provider failed, named after it ("Exa rate-limited the search"). */
export const describeProviderError = (
  provider: { label: string; rejectedKey: string },
  cause: unknown,
): string => {
  const { label } = provider;
  const { kind, status } = classifyModelError(cause);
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

const MESSAGE_MAX_CHARS = 300;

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
  const { kind, model } = classifyModelError(cause);
  if (model || kind === "timedOut") {
    return MODEL_FAILURES[kind];
  }
  return UNEXPECTED_FAILURE;
};

/** The raw error behind a safe message, for the server log only. */
export const warnRaw = (context: string, cause: unknown): void => {
  console.warn(`[plugin:web-search] ${context}`, cause);
};
