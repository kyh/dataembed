/**
 * The copilot's model, from the workspace's AI settings (Settings → AI), resolved from the
 * verified caller on every model step so a settings change applies to the next step.
 *
 * - AI Gateway: the gateway model id; eve routes it with the deployment's gateway credentials.
 * - The workspace's own Anthropic/OpenAI key: a live provider model built per step, so the key
 *   is never written into eve's durable session state.
 * - Not configured: the step fails with the reason the settings page shows.
 */
import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";
import { copilotWorkspace } from "@repo/service/agent-tools/copilot-auth";
import { aiUnavailableReason, loadAiConfig } from "@repo/service/ai/ai-config";
import { modelForConfig } from "@repo/service/ai/model";

/**
 * Context window declared for a workspace's own model, at session start and on every step. Every
 * model the settings offer has at least this much. Declaring it keeps eve from looking the model
 * up in the AI Gateway catalog, which doesn't list provider-native ids such as
 * `claude-3-5-haiku-20241022` and would fail the selection before any model call.
 */
const BYO_SESSION_CONTEXT_WINDOW = 128_000;

/**
 * The session-level selection eve keeps as a default (it must be a model id, never a live model
 * or a key): the gateway model itself, or for a workspace's own key a gateway-style placeholder
 * that every step replaces. The explicit context window keeps a provider-native id that the
 * gateway catalog spells differently from failing the session before its first step.
 */
export const sessionModel = async (caller: CopilotCaller | null) => {
  const { organizationId } = copilotWorkspace(caller);
  const config = await loadAiConfig(organizationId);
  return config.provider === "gateway"
    ? config.model
    : {
        model: `${config.provider}/${config.model}`,
        modelContextWindowTokens: BYO_SESSION_CONTEXT_WINDOW,
      };
};

/**
 * The model for one step: a gateway id, or a live model for a workspace's own key, which carries
 * its context window like the session selection does (see `BYO_SESSION_CONTEXT_WINDOW`).
 */
export const stepModel = async (caller: CopilotCaller | null) => {
  const { organizationId } = copilotWorkspace(caller);
  const config = await loadAiConfig(organizationId);
  const unavailable = aiUnavailableReason(config);
  if (unavailable) {
    throw new Error(unavailable);
  }
  if (config.provider === "gateway") {
    return config.model;
  }
  const resolved = modelForConfig(config);
  if (!resolved) {
    throw new Error("AI is not configured for this workspace. Choose a model in Settings → AI.");
  }
  return { model: resolved.model, modelContextWindowTokens: BYO_SESSION_CONTEXT_WINDOW };
};
