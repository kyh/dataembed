// Workspaces bring no keys of their own: every AI feature runs on the deployment's one agent.
import { env } from "../env";

export const AGENT_UNAVAILABLE_MESSAGE =
  "AI isn't available on this deployment yet: whoever runs dataembed sets its Anthropic agent up.";

export interface AgentSettings {
  apiKey: string;
  agentId: string;
  environmentId: string;
}

export const agentSettings = (): AgentSettings | null => {
  const {
    ANTHROPIC_AGENT_ID: agentId,
    ANTHROPIC_API_KEY: apiKey,
    ANTHROPIC_ENVIRONMENT_ID: environmentId,
  } = env;
  return apiKey && agentId && environmentId ? { agentId, apiKey, environmentId } : null;
};

/** A production server ignores `AGENT_PLATFORM_FAKE`, so no deployment can run on it. */
export const devAgentOn = () => process.env.NODE_ENV === "development" && env.AGENT_PLATFORM_FAKE;

export const agentUnavailableReason = (): string | null =>
  agentSettings() === null && !devAgentOn() ? AGENT_UNAVAILABLE_MESSAGE : null;
