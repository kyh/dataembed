import type { ConversationState, EveMessage } from "eve/react";
import { z } from "zod";

import type { AiProvider } from "@repo/contract/ai/ai-schema";
import { AI_PROVIDER_LABELS, AI_SETTINGS_LOCATION } from "@repo/contract/ai/ai-schema";
import { COPILOT_UNREACHABLE_MESSAGE } from "@repo/contract/ai/ai-setup-copy";
import { MODEL_ERROR_MESSAGES } from "@repo/plugin-sdk/model-error";

/** A request to eve that a server failed: eve's `ClientError`, read by its status. */
const serverFailureSchema = z.object({ status: z.number().min(500) });

/** Whether a request to eve failed on the server's side (eve, or the proxy in front of it). */
export const isServerFailure = (error: Error | undefined): boolean =>
  serverFailureSchema.safeParse(error).success;

/**
 * What to tell the person about a failed request to eve. A stopped eve answers with its proxy's
 * bare "Internal Server Error", or a page of HTML, so a server failure's own words aren't shown.
 */
export const requestFailureMessage = (error: Error): string =>
  isServerFailure(error) ? COPILOT_UNREACHABLE_MESSAGE : error.message;

/** What the person reads when their answer to an approval didn't go through. */
export const approvalFailureMessage = (error?: Error): string => {
  const reason = error ? requestFailureMessage(error) : "";
  return `Couldn't send your answer${reason === "" ? "." : `: ${reason}`}`;
};

/** Whether the person's last message is theirs to send again: it never arrived, or its turn failed. */
export const isUndelivered = (
  message?: Pick<EveMessage, "metadata">,
  turn?: Pick<ConversationState["turns"][string], "status">,
): boolean => turn?.status === "failed" || message?.metadata?.status === "failed";

/** What eve reports on `turn.failed` / `session.failed`. */
const turnFailureSchema = z.object({
  code: z.string(),
  details: z.unknown().optional(),
  message: z.string(),
});

type TurnFailure = z.infer<typeof turnFailureSchema>;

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
  return turnFailureSchema.safeParse(event?.data).data ?? null;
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

export interface FailureNotice {
  message: string;
  /** Show a link to Settings → AI & agents (credentials need fixing there). */
  linkToSettings: boolean;
}

/**
 * What to tell the person about a failed turn. eve reports a failed model call only as text and
 * details (its event can't carry our classification), and words every rejected credential as
 * the AI Gateway's, so a rejection is described here by the provider the workspace actually uses:
 * the deployment's gateway credentials or (provider not known yet) a rejected key, in the words
 * every surface uses (`MODEL_ERROR_MESSAGES`), or the workspace's own key, by name. Other
 * failures show the provider's own message on a workspace key, and eve's on the gateway.
 */
export const describeFailure = (
  failure: TurnFailure,
  provider: AiProvider | null,
): FailureNotice => {
  if (provider === "gateway" || provider === null) {
    if (!isAuthFailure(failure)) {
      return { linkToSettings: false, message: failure.message };
    }
    const message =
      provider === "gateway"
        ? MODEL_ERROR_MESSAGES.rejectedGatewayKey
        : MODEL_ERROR_MESSAGES.rejectedKey;
    return { linkToSettings: true, message };
  }
  if (isAuthFailure(failure)) {
    return {
      linkToSettings: true,
      message: `Your ${AI_PROVIDER_LABELS[provider]} key was rejected. Update it in ${AI_SETTINGS_LOCATION}, then start a new conversation.`,
    };
  }
  const upstream = failureDetailsSchema.safeParse(failure.details).data?.upstreamMessage;
  return { linkToSettings: false, message: upstream ?? failure.message };
};
