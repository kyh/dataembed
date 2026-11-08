/** Anthropic's agent session webhook, verified with its signing key (`serveAgentWebhook`). */
import { serveAgentWebhook } from "@repo/service/agent/webhook";

export const POST = (request: Request) => serveAgentWebhook(request);
