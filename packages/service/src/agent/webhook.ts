/**
 * Anthropic's agent session webhook (`/api/agent/webhook`): a notice that a session changed. A
 * delivery is verified with ANTHROPIC_WEBHOOK_SIGNING_KEY and only names the session, whose row is
 * then synced from the platform (`syncAgentSession`), so a retried, repeated or late delivery
 * changes nothing. A run starting rotates the session's token, since it may outlive the one it has.
 *
 * Answers 204 for a delivery handled or not ours (a session we don't know, an event we don't
 * follow), 401 for one that doesn't verify, 503 while AI is off here, and 500 for a failure
 * Anthropic should retry.
 */
import { db } from "@repo/db/drizzle-client";

import { env } from "../env";
import { AgentPlatformError } from "./platform";
import type { AgentWebhookEvent } from "./platform";
import type { AgentRuntime } from "./runtime";
import { deploymentAgentRuntime } from "./runtime";
import { syncAgentSession } from "./session-state";

export interface AgentWebhookOptions {
  /** The deployment's by default. */
  runtime?: AgentRuntime | null;
  /** ANTHROPIC_WEBHOOK_SIGNING_KEY by default. */
  signingKey?: string;
}

const answer = (status: number, message?: string) =>
  message === undefined ? new Response(null, { status }) : Response.json({ message }, { status });

/** The verified delivery, or null when it doesn't verify. */
const unwrapped = (runtime: AgentRuntime, body: string, headers: Headers, signingKey: string) => {
  try {
    return runtime.platform.unwrapWebhook(body, headers, signingKey);
  } catch (error) {
    if (error instanceof AgentPlatformError && error.failure === "unauthorized") {
      return null;
    }
    throw error;
  }
};

const syncSession = async (runtime: AgentRuntime, event: AgentWebhookEvent) => {
  if (event.kind !== "session") {
    return;
  }
  const row = await db.query.agentSession.findFirst({
    where: { anthropicSessionId: event.sessionId },
  });
  if (row) {
    await syncAgentSession(runtime, row, { rotate: event.change === "runStarted" });
  }
};

/** Handles one webhook delivery (see the module comment). */
export const serveAgentWebhook = async (
  request: Request,
  {
    runtime = deploymentAgentRuntime(),
    signingKey = env.ANTHROPIC_WEBHOOK_SIGNING_KEY,
  }: AgentWebhookOptions = {},
): Promise<Response> => {
  if (signingKey === undefined) {
    return answer(401, "Agent webhooks aren't set up on this deployment.");
  }
  if (runtime === null) {
    return answer(503, "AI isn't available on this deployment.");
  }
  try {
    const event = unwrapped(runtime, await request.text(), request.headers, signingKey);
    if (event === null) {
      return answer(401, "The delivery doesn't verify.");
    }
    await syncSession(runtime, event);
    return answer(204);
  } catch (error) {
    console.error("[agent] a webhook delivery failed", error);
    return answer(500, "The delivery couldn't be handled; retry it.");
  }
};
