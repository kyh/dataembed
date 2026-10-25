import { z } from "zod";

import type { AiProvider } from "@repo/contract/ai/ai-schema";

/** What eve reports on `turn.failed` / `session.failed`. */
export interface TurnFailure {
  code: string;
  details?: unknown;
  message: string;
}

const failureDetailsSchema = z.object({
  gatewayType: z.string().optional(),
  statusCode: z.number().optional(),
  upstreamMessage: z.string().optional(),
  upstreamStatusCode: z.number().optional(),
  upstreamType: z.string().optional(),
});

const AUTH_STATUS = new Set([401, 403]);

/** The most recent turn or session failure in an eve event stream, if any. */
export const latestFailure = (
  events: readonly { data?: unknown; type: string }[],
): TurnFailure | null => {
  const event = events.findLast(
    (candidate) => candidate.type === "turn.failed" || candidate.type === "session.failed",
  );
  const parsed = z
    .object({ code: z.string(), details: z.unknown().optional(), message: z.string() })
    .safeParse(event?.data);
  return parsed.success ? parsed.data : null;
};

/**
 * Whether the model provider refused the credentials. eve rewrites any `authentication_error`
 * as "AI Gateway received no credentials", even when the call went to the workspace's own key.
 */
export const isAuthFailure = (failure: TurnFailure): boolean => {
  if (failure.code !== "MODEL_CALL_FAILED") {
    return false;
  }
  const details = failureDetailsSchema.safeParse(failure.details).data ?? {};
  return (
    AUTH_STATUS.has(details.upstreamStatusCode ?? 0) ||
    AUTH_STATUS.has(details.statusCode ?? 0) ||
    details.upstreamType === "authentication_error" ||
    details.gatewayType === "authentication_error" ||
    /AI Gateway received no credentials/iu.test(failure.message)
  );
};

const PROVIDER_NAMES: Record<Exclude<AiProvider, "gateway">, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
};

export interface FailureNotice {
  message: string;
  /** Show a link to Settings → AI (the workspace's own key needs replacing). */
  linkToSettings: boolean;
}

/**
 * What to tell the person about a failed turn. With the workspace's own provider key, eve's
 * gateway-flavoured text would point at the wrong fix: a rejected key says so, other failures
 * show the provider's own message.
 */
export const describeFailure = (
  failure: TurnFailure,
  provider: AiProvider | null,
): FailureNotice => {
  if (provider === null || provider === "gateway") {
    return { linkToSettings: false, message: failure.message };
  }
  if (isAuthFailure(failure)) {
    return {
      linkToSettings: true,
      message: `Your ${PROVIDER_NAMES[provider]} key was rejected. Update it in Settings → AI, then start a new conversation.`,
    };
  }
  const upstream = failureDetailsSchema.safeParse(failure.details).data?.upstreamMessage;
  return { linkToSettings: false, message: upstream ?? failure.message };
};
