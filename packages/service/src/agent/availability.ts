/**
 * Whether this deployment can run the agent: every AI feature (the copilot, AI fill, web-search
 * imports) runs on one Claude Managed Agents agent, reached with the deployment's Anthropic key.
 * Workspaces bring no keys of their own, so what's missing is the deployment's to set.
 */
import { env } from "../env";

export const AGENT_UNAVAILABLE_MESSAGE =
  "AI isn't available on this deployment yet: whoever runs dataembed sets its Anthropic agent up.";

/** Why the agent can't run here, or null when the deployment has what it needs. */
export const agentUnavailableReason = (): string | null =>
  env.ANTHROPIC_API_KEY && env.ANTHROPIC_AGENT_ID && env.ANTHROPIC_ENVIRONMENT_ID
    ? null
    : AGENT_UNAVAILABLE_MESSAGE;
