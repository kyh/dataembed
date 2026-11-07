/**
 * How AI setup reads to the viewer, wherever AI can't run (the plugin pages, the AI settings, the
 * copilot): what an admin is told to fix, and what a member, who can't, is asked to do instead.
 * Client-safe.
 */
import type { AiSettings } from "./ai-schema";
import { AI_PROVIDER_LABELS, AI_SETTINGS_LOCATION } from "./ai-schema";

/**
 * What a member reads wherever AI can't run: only admins can change the AI settings, so the
 * service's "add your key in Settings → AI & agents" is no use to them.
 */
export const ASK_ADMIN_FOR_AI =
  "AI is not configured for this workspace. Ask a workspace admin to set up AI.";

/** What a member reads when the model provider rejected the workspace's AI credentials. */
export const ASK_ADMIN_FOR_AI_CREDENTIALS =
  "The model provider rejected this workspace's AI credentials. Ask a workspace admin to check the AI settings.";

/** What anyone reads while eve, which runs the copilot, doesn't answer: nothing there to set up. */
export const COPILOT_UNREACHABLE_MESSAGE =
  "The copilot can't be reached right now. Try again in a moment.";

/**
 * Whether a service message (a plugin's status, a failed call) is fixed in the AI settings: it
 * names them (`AI_SETTINGS_LOCATION`).
 */
export const pointsToAiSettings = (message: string | null): boolean =>
  message?.includes(AI_SETTINGS_LOCATION) ?? false;

/**
 * A service message about AI setup, for this viewer: one who may change the AI settings
 * (`ai.updateSettings`) gets it as is (it says where to fix it), anyone else the ask-an-admin
 * copy. Other messages pass through.
 */
export const aiSetupMessageFor = (message: string, mayChange: boolean): string =>
  mayChange || !pointsToAiSettings(message) ? message : ASK_ADMIN_FOR_AI;

type AiStatus = Pick<AiSettings, "gatewayAvailable" | "hasApiKey" | "provider" | "ready">;

/**
 * Why AI can't run, worded for the AI settings page itself, where the form to fix it sits right
 * below (the service's message points at this very page); null when it can run. A provider key
 * that is stored but doesn't make AI ready can't be read anymore (the encryption key changed).
 * `mayChange`: the viewer may change the AI settings.
 */
export const aiSettingsPageStatus = (settings: AiStatus, mayChange: boolean): string | null => {
  if (settings.ready) {
    return null;
  }
  if (!mayChange) {
    return ASK_ADMIN_FOR_AI;
  }
  if (settings.provider === "gateway") {
    return settings.gatewayAvailable
      ? "AI is not configured."
      : "AI is not configured: this deployment has no AI Gateway key. Add an Anthropic or OpenAI key below.";
  }
  const name = AI_PROVIDER_LABELS[settings.provider];
  return settings.hasApiKey
    ? `The stored ${name} API key can't be read anymore (the encryption key changed). Enter the key again below.`
    : `AI is not configured: add your ${name} API key below.`;
};
