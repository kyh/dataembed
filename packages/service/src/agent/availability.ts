/**
 * Whether this deployment can run the agent: every AI feature (the copilot, AI fill, web-search
 * imports) runs on one Claude Managed Agents agent, reached with the deployment's Anthropic key.
 * Workspaces bring no keys of their own, so what's missing is the deployment's to set.
 */
import { env } from "../env";

export const AGENT_UNAVAILABLE_MESSAGE =
  "AI isn't available on this deployment yet: whoever runs dataembed sets its Anthropic agent up.";

/** The deployment's agent: its Anthropic key, and the agent and environment `ant apply` made. */
export interface AgentSettings {
  apiKey: string;
  agentId: string;
  environmentId: string;
}

/** The deployment's agent settings, or null while any is missing. */
export const agentSettings = (): AgentSettings | null => {
  const {
    ANTHROPIC_AGENT_ID: agentId,
    ANTHROPIC_API_KEY: apiKey,
    ANTHROPIC_ENVIRONMENT_ID: environmentId,
  } = env;
  return apiKey && agentId && environmentId ? { agentId, apiKey, environmentId } : null;
};

/** Why the agent can't run here, or null when the deployment has what it needs. */
export const agentUnavailableReason = (): string | null =>
  agentSettings() === null ? AGENT_UNAVAILABLE_MESSAGE : null;
