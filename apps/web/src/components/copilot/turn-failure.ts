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

const FAILURE_TYPES: ReadonlySet<string> = new Set(["session.failed", "turn.failed"]);

/** Parking, not progress: eve reports these after a turn ends, failed or not. */
const PARK_TYPES: ReadonlySet<string> = new Set(["session.waiting", "turn.waiting"]);

const isTurnOrSession = (type: string) =>
  (type.startsWith("turn.") || type.startsWith("session.")) && !PARK_TYPES.has(type);

/**
 * The failure the conversation is stuck on, if any: the latest turn or session event, when that
 * is a failure. A failure followed by a turn that went on to run (`turn.started`,
 * `turn.completed`, `session.completed`) is history, not the state to report.
 */
export const latestFailure = (
  events: readonly { data?: unknown; type: string }[],
): TurnFailure | null => {
  const latest = events.findLast((candidate) => isTurnOrSession(candidate.type));
  const event = latest && FAILURE_TYPES.has(latest.type) ? latest : undefined;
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
  /** Show a link to Settings → AI & agents (credentials need fixing there). */
  linkToSettings: boolean;
}

/**
 * What to tell the person about a failed turn. eve words every rejected credential as the AI
 * Gateway's, so a rejection is described by the provider the workspace actually uses: the
 * deployment's gateway credentials, the workspace's own key, or (provider not known yet) neither.
 * Other failures show the provider's own message on a workspace key, and eve's on the gateway.
 */
export const describeFailure = (
  failure: TurnFailure,
  provider: AiProvider | null,
): FailureNotice => {
  if (provider === "gateway") {
    return isAuthFailure(failure)
      ? {
          linkToSettings: true,
          message:
            "The AI Gateway rejected this deployment's credentials. Ask whoever runs dataembed to check AI_GATEWAY_API_KEY, or add your own Anthropic or OpenAI key in Settings → AI & agents.",
        }
      : { linkToSettings: false, message: failure.message };
  }
  if (provider === null) {
    return isAuthFailure(failure)
      ? {
          linkToSettings: true,
          message: "The model provider rejected the credentials. Check Settings → AI & agents.",
        }
      : { linkToSettings: false, message: failure.message };
  }
  if (isAuthFailure(failure)) {
    return {
      linkToSettings: true,
      message: `Your ${PROVIDER_NAMES[provider]} key was rejected. Update it in Settings → AI & agents, then start a new conversation.`,
    };
  }
  const upstream = failureDetailsSchema.safeParse(failure.details).data?.upstreamMessage;
  return { linkToSettings: false, message: upstream ?? failure.message };
};
