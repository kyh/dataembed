import { firstLine } from "@repo/contract/text";
import { classifyModelError, describeModelError } from "@repo/plugin-sdk/model-error";
import { z } from "zod";

/**
 * User-safe words for what went wrong. The run log is read by every member of the workspace, and
 * a search or model provider's error text can echo request details (key fragments, account ids,
 * request URLs), so messages people read get a category derived from the status or the kind of
 * error (a failed model call in the SDK's words, `describeModelError`), and the raw error goes to
 * the server log through `warnRaw`.
 */

/**
 * The gateway search provider's words for rejected credentials (see `SearchProvider`): the AI
 * Gateway's credentials belong to the deployment, not to a workspace's settings.
 */
export const GATEWAY_SEARCH_REJECTED =
  "AI Gateway rejected this deployment's credentials — ask whoever runs dataembed to check AI_GATEWAY_API_KEY";

export const UNEXPECTED_FAILURE = "unexpected error";

/** Errors from the app's own services (`ORPCError`): their messages are written for people. */
const serviceError = z.object({
  code: z.string(),
  defined: z.boolean(),
  message: z.string(),
  name: z.literal("ORPCError"),
});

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

/**
 * Why turning a search result into a record failed: the app's own message for a refused read or
 * write (a value that doesn't fit the field), the category of a failed model call, or "unexpected
 * error" for anything else.
 */
export const describeCandidateError = (cause: unknown): string => {
  const service = serviceError.safeParse(cause);
  if (service.success && service.data.message.trim()) {
    return firstLine(service.data.message, MESSAGE_MAX_CHARS);
  }
  const { kind, model } = classifyModelError(cause);
  if (model || kind === "timedOut") {
    return describeModelError(cause);
  }
  return UNEXPECTED_FAILURE;
};

/** The raw error behind a safe message, for the server log only. */
export const warnRaw = (context: string, cause: unknown): void => {
  console.warn(`[plugin:web-search] ${context}`, cause);
};
