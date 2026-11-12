// Workspaces bring no keys of their own: every AI feature runs on the deployment's one agent
// (`apps/web/agent`), its models through the Vercel AI Gateway.
import { env } from "../env";

export const AGENT_UNAVAILABLE_MESSAGE =
  "AI isn't available on this deployment yet: whoever runs dataembed connects it to the Vercel AI Gateway.";

/** A production server ignores `AGENT_MOCK_MODEL`, so no deployment answers with it. */
export const agentMockModelOn = () =>
  process.env.NODE_ENV === "development" && env.AGENT_MOCK_MODEL;

/** On Vercel the gateway takes the deployment's OIDC token; anywhere else, its key. */
export const gatewayReachable = () =>
  env.AI_GATEWAY_API_KEY !== undefined || process.env.VERCEL === "1";

export const agentUnavailableReason = (): string | null =>
  gatewayReachable() || agentMockModelOn() ? null : AGENT_UNAVAILABLE_MESSAGE;

/** How the mock model answers: what it was told, or a command's output, after this. */
export const MOCK_MODEL_REPLY = "You said: ";
