import type { AiSettings } from "@repo/contract/ai/ai-schema";

/**
 * What a member reads wherever AI can't run: only admins can change the AI settings, so the
 * service's "add your key in Settings → AI & agents" is no use to them.
 */
export const ASK_ADMIN_FOR_AI =
  "AI is not configured for this workspace. Ask a workspace admin to set up AI.";

/** What a member reads when the model provider rejected the workspace's AI credentials. */
export const ASK_ADMIN_FOR_AI_CREDENTIALS =
  "The model provider rejected this workspace's AI credentials. Ask a workspace admin to check the AI settings.";

/** The service's pointer to the AI settings page, part of its AI-is-not-configured messages. */
const AI_SETTINGS_HINT = "Settings → AI & agents";

/** Whether a service message (a plugin's status, a failed call) is fixed in the AI settings. */
export const pointsToAiSettings = (message: string | null): boolean =>
  message?.includes(AI_SETTINGS_HINT) ?? false;

/**
 * A service message about AI setup, for this viewer: admins get it as is (it says where to fix
 * it), members the ask-an-admin copy. Other messages pass through.
 */
export const aiSetupMessageFor = (message: string, admin: boolean): string =>
  admin || !pointsToAiSettings(message) ? message : ASK_ADMIN_FOR_AI;

const PROVIDER_NAMES = { anthropic: "Anthropic", openai: "OpenAI" } as const;

type AiStatus = Pick<AiSettings, "gatewayAvailable" | "hasApiKey" | "provider" | "ready">;

/**
 * Why AI can't run, worded for the AI settings page itself, where the form to fix it sits right
 * below (the service's message points at this very page); null when it can run. A provider key
 * that is stored but doesn't make AI ready can't be read anymore (the encryption key changed).
 */
export const aiSettingsPageStatus = (settings: AiStatus, admin: boolean): string | null => {
  if (settings.ready) {
    return null;
  }
  if (!admin) {
    return ASK_ADMIN_FOR_AI;
  }
  if (settings.provider === "gateway") {
    return settings.gatewayAvailable
      ? "AI is not configured."
      : "AI is not configured: this deployment has no AI Gateway key. Add an Anthropic or OpenAI key below.";
  }
  const name = PROVIDER_NAMES[settings.provider];
  return settings.hasApiKey
    ? `The stored ${name} API key can't be read anymore (the encryption key changed). Enter the key again below.`
    : `AI is not configured: add your ${name} API key below.`;
};
