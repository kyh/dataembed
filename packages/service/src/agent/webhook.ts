// A delivery only names the session, whose row is then synced from the platform, so a retried or
// late delivery changes nothing. A run starting rotates the token: it may outlive the one it has.
// 204 for a delivery that isn't ours too; 500 only for a failure Anthropic should retry.
import { db } from "@repo/db/drizzle-client";

import { env } from "../env";
import { AgentPlatformError } from "./platform";
import type { AgentWebhookEvent } from "./platform";
import type { AgentRuntime } from "./runtime";
import { deploymentAgentRuntime } from "./runtime";
import { syncAgentSession } from "./session-state";

export interface AgentWebhookOptions {
  runtime?: AgentRuntime | null;
  signingKey?: string;
}

const answer = (status: number, message?: string) =>
  message === undefined ? new Response(null, { status }) : Response.json({ message }, { status });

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
