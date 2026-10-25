/**
 * Model-call failures in words a workspace admin can act on. Provider errors carry raw response
 * bodies and request details; only the status and the error kind are turned into a message.
 */
import { z } from "zod";

const MAX_DETAIL_CHARS = 200;

const modelFailure = z.object({
  cause: z.object({ code: z.string().optional() }).loose().optional(),
  message: z.string().default(""),
  name: z.string().default("Error"),
  statusCode: z.number().int().optional(),
});

const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
]);

const firstLine = (text: string) => {
  const [line = ""] = text.split("\n");
  return line.length > MAX_DETAIL_CHARS ? `${line.slice(0, MAX_DETAIL_CHARS - 1)}…` : line;
};

const byStatus = (status: number, gateway: boolean, message: string) => {
  if (status === 401 || status === 403) {
    return gateway
      ? "The AI Gateway rejected this deployment's credentials."
      : "The provider rejected the API key. Check it in Settings → AI & agents.";
  }
  if (status === 404) {
    return "The model isn't available from this provider. Check the model id in Settings → AI & agents.";
  }
  if (status === 429) {
    return "The provider is rate limiting requests. Try again in a moment.";
  }
  if (status >= 500) {
    return `The provider had an error (${status}). Try again later.`;
  }
  return `The provider rejected the request: ${firstLine(message)}`;
};

/** A short, safe explanation of why a model call failed. */
export const describeModelError = (cause: unknown): string => {
  const parsed = modelFailure.safeParse(cause);
  if (!parsed.success) {
    return "The model call failed.";
  }
  const { cause: inner, message, name, statusCode } = parsed.data;
  if (name === "AbortError" || name === "TimeoutError") {
    return "The model didn't answer in time.";
  }
  if (name === "AI_LoadAPIKeyError" || name === "LoadAPIKeyError") {
    return "No API key is configured for this provider.";
  }
  if (name.includes("ModelNotFound")) {
    return "The model isn't available from this provider. Check the model id in Settings → AI & agents.";
  }
  if (statusCode !== undefined) {
    return byStatus(statusCode, name.startsWith("Gateway"), message);
  }
  if (inner?.code && NETWORK_CODES.has(inner.code)) {
    return "Couldn't reach the model provider.";
  }
  return "The model call failed.";
};
