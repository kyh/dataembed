import { AI_SETTINGS_LOCATION, REJECTED_GATEWAY_CREDENTIALS } from "@repo/contract/ai/ai-schema";
import type { ModelErrorKind } from "@repo/plugin-sdk/model-error";
import { classifyModelError } from "@repo/plugin-sdk/model-error";

import type { AiConfig } from "../config";

/**
 * Messages a failed AI cell stores. A cell's error is shown to everyone who can see the grid,
 * and provider error text can echo request details (header names, key fragments, account ids),
 * so cells get one of these and the raw error goes to the server log.
 */
export const MODEL_ERROR_MESSAGES = {
  failed: "The model call failed. Try again.",
  modelNotFound: `The model isn't available from its provider. Check the model in ${AI_SETTINGS_LOCATION}.`,
  noKey: `No API key is configured for the model provider. Add one in ${AI_SETTINGS_LOCATION}.`,
  rateLimited: "The model provider is rate limiting requests. Try again in a few minutes.",
  rejectedGatewayKey: REJECTED_GATEWAY_CREDENTIALS,
  rejectedKey: `The model provider rejected the API key. Check ${AI_SETTINGS_LOCATION}.`,
  timedOut: "The model took too long to answer.",
  unreachable: "Couldn't reach the model provider. Try again.",
} as const satisfies Record<Exclude<ModelErrorKind, "format">, string>;

/** The message a failed cell stores for a model call that threw `cause`. */
export const describeModelError = (cause: unknown, outputType: AiConfig["outputType"]): string => {
  const { kind } = classifyModelError(cause);
  return kind === "format"
    ? `The model's answer didn't fit the ${outputType} format. Run it again or make the prompt more specific.`
    : MODEL_ERROR_MESSAGES[kind];
};
