/**
 * Model-call failures in words a workspace admin can act on. Provider errors carry raw response
 * bodies and request details; only the kind of failure (`classifyModelError`) and its status
 * become a message (the provider's own first line only for a request it refused for another
 * reason).
 */
import { AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import { firstLine } from "@repo/contract/text";
import type { ModelErrorKind } from "@repo/plugin-sdk/model-error";
import { classifyModelError } from "@repo/plugin-sdk/model-error";

const MAX_DETAIL_CHARS = 200;

const MESSAGES: Record<Exclude<ModelErrorKind, "failed">, string> = {
  format: "The model's answer didn't have the expected shape.",
  modelNotFound: `The model isn't available from this provider. Check the model id in ${AI_SETTINGS_LOCATION}.`,
  noKey: "No API key is configured for this provider.",
  rateLimited: "The provider is rate limiting requests. Try again in a moment.",
  rejectedGatewayKey: "The AI Gateway rejected this deployment's credentials.",
  rejectedKey: `The provider rejected the API key. Check it in ${AI_SETTINGS_LOCATION}.`,
  timedOut: "The model didn't answer in time.",
  unreachable: "Couldn't reach the model provider.",
};

/** A short, safe explanation of why a model call failed. */
export const describeModelError = (cause: unknown): string => {
  const { kind, message, status } = classifyModelError(cause);
  if (kind !== "failed") {
    return MESSAGES[kind];
  }
  if (status === undefined) {
    return "The model call failed.";
  }
  return status >= 500
    ? `The provider had an error (${status}). Try again later.`
    : `The provider rejected the request: ${firstLine(message, MAX_DETAIL_CHARS)}`;
};
