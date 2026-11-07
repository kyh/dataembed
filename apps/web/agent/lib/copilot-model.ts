/**
 * The copilot's model, from the workspace's AI settings (Settings → AI & agents), resolved from
 * the verified caller on every model step so a settings change applies to the next step.
 *
 * - AI Gateway: the gateway model id; eve routes it with the deployment's gateway credentials.
 * - The workspace's own Anthropic/OpenAI key: a live provider model built per step, so the key
 *   is never written into eve's durable session state.
 * - Not configured: the step fails with the reason the settings page shows.
 * - Settings that can't be loaded (the database): the step fails with
 *   `AI_SETTINGS_FAILED_MESSAGE`; the cause is only logged.
 */
import type { AiProvider } from "@repo/contract/ai/ai-schema";
import type { CopilotCaller } from "@repo/service/agent-tools/copilot-auth";
import { copilotPrincipal } from "@repo/service/agent-tools/copilot-auth";
import { aiUnavailableReason, loadAiConfig } from "@repo/service/ai/ai-config";
import { modelForConfig } from "@repo/service/ai/model";

import { copilotStanding } from "./copilot-tools";

export const AI_SETTINGS_FAILED_MESSAGE =
  "The copilot couldn't load this workspace's AI settings. Try again.";

/**
 * Loads the workspace's AI settings, alongside `standing` (a step's membership check), whose
 * refusal is the error when it fails: the settings' failure is then neither logged nor told. eve
 * turns a failure here into the turn's MODEL_SELECTION_FAILED and shows its message, and a
 * database error's message holds the failed query (`select … "secret" … from "ai_settings"`), so
 * the error is only logged (with its cause) and the step fails with `AI_SETTINGS_FAILED_MESSAGE`,
 * without the cause (eve walks cause chains into the turn too).
 */
const loadAiSettings = async (organizationId: string, standing?: Promise<unknown>) => {
  const [checked, loaded] = await Promise.allSettled([standing, loadAiConfig(organizationId)]);
  if (checked.status === "rejected") {
    throw checked.reason;
  }
  if (loaded.status === "rejected") {
    console.error("[copilot] couldn't load AI settings", loaded.reason);
    throw new Error(AI_SETTINGS_FAILED_MESSAGE);
  }
  return loaded.value;
};

/** For model ids the table below doesn't know: small enough for any current chat model. */
const DEFAULT_CONTEXT_WINDOW = 32_000;
/** OpenAI ids that name the original 8k GPT-4 exactly (`gpt-4-turbo` and `gpt-4o` are larger). */
const OPENAI_EXACT_WINDOWS = new Map([
  ["gpt-4", 8192],
  ["gpt-4-0613", 8192],
]);
/** OpenAI id prefixes and their windows; the first match wins. */
const OPENAI_PREFIX_WINDOWS: readonly (readonly [prefix: string, tokens: number])[] = [
  ["gpt-4o", 128_000],
  ["gpt-4.1", 128_000],
  ["gpt-4-turbo", 128_000],
  ["gpt-5", 128_000],
  ["o1", 128_000],
  ["o3", 128_000],
  ["o4", 128_000],
  ["gpt-3.5-turbo", 16_385],
];

/**
 * The context window declared for a workspace's own model, at session start and on every step,
 * so eve compacts the conversation before it outgrows the model. Ids are free text, so this is a
 * prefix table that errs low: Claude models have 200k tokens; recent OpenAI models at least
 * 128k; the original GPT-4 8k and GPT-3.5 Turbo 16k; anything else gets 32k. Declaring a window
 * also keeps eve from looking the model up in the AI Gateway catalog, which doesn't list
 * provider-native ids such as `claude-3-5-haiku-20241022` and would fail the selection before
 * any model call.
 */
export const contextWindowFor = (provider: AiProvider, modelId: string): number => {
  const id = modelId.trim().toLowerCase();
  if (provider === "anthropic") {
    return id.startsWith("claude-") ? 200_000 : DEFAULT_CONTEXT_WINDOW;
  }
  if (provider === "openai") {
    const prefixed = OPENAI_PREFIX_WINDOWS.find(([prefix]) => id.startsWith(prefix));
    return OPENAI_EXACT_WINDOWS.get(id) ?? prefixed?.[1] ?? DEFAULT_CONTEXT_WINDOW;
  }
  return DEFAULT_CONTEXT_WINDOW;
};

/**
 * The session-level selection eve keeps as a default (it must be a model id, never a live model
 * or a key): the gateway model itself, or for a workspace's own key a gateway-style placeholder
 * that every step replaces. The placeholder never serves a model call: eve's only model work
 * outside a step is a session's `compact` route, which copilot tokens can't reach
 * (`authorizeCopilotRequest`). The explicit context window keeps a provider-native id that the
 * gateway catalog spells differently from failing the session before its first step.
 */
export const sessionModel = async (caller: CopilotCaller | null) => {
  const { organizationId } = copilotPrincipal(caller);
  const config = await loadAiSettings(organizationId);
  return config.provider === "gateway"
    ? config.model
    : {
        model: `${config.provider}/${config.model}`,
        modelContextWindowTokens: contextWindowFor(config.provider, config.model),
      };
};

/**
 * The model for one step: a gateway id, or a live model for a workspace's own key, which carries
 * its context window like the session selection does (see `contextWindowFor`).
 */
export const stepModel = async (caller: CopilotCaller | null) => {
  const { organizationId } = copilotPrincipal(caller);
  // Every step re-checks, so a turn ends once its person is removed or the copilot turned off.
  const config = await loadAiSettings(organizationId, copilotStanding(caller));
  const resolved = modelForConfig(config);
  if (!resolved) {
    throw new Error(aiUnavailableReason(config) ?? AI_SETTINGS_FAILED_MESSAGE);
  }
  if (config.provider === "gateway") {
    return config.model;
  }
  return {
    model: resolved.model,
    modelContextWindowTokens: contextWindowFor(config.provider, config.model),
  };
};
