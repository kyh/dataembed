/**
 * Whether a plugin can work in a workspace, independent of whether it is enabled: AI configured
 * (`requiresAi`), at least one of its `requiresAnySecret` keys available (stored or env), and its
 * own `status.check`s. The first unmet requirement is the status message.
 */
import type { PluginStatus } from "@repo/contract/plugin/plugin-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";

import { getAiSettings } from "../ai/ai-settings";
import { withDeadline } from "./deadline";
import type { LoadedPlugin } from "./registry";

export interface PluginReadinessState {
  status: PluginStatus;
  statusMessage: string | null;
}

const READY: PluginReadinessState = { status: "ready", statusMessage: null };

const needs = (statusMessage: string): PluginReadinessState => ({
  status: "needs_configuration",
  statusMessage,
});

const missingSecretsMessage = (plugin: LoadedPlugin, keys: readonly string[]) => {
  const labels = keys.map((key) => plugin.manifest.secrets[key]?.label ?? key);
  return `Add ${labels.length > 1 ? "one of: " : ""}${labels.join(", ")} to use ${plugin.manifest.name}.`;
};

/** Readiness, checked with a context of the workspace (the checks may read secrets and AI). */
export const pluginReadiness = async (
  plugin: LoadedPlugin,
  ctx: PluginContext,
): Promise<PluginReadinessState> => {
  const { manifest } = plugin;
  try {
    if (manifest.requiresAi) {
      const ai = await getAiSettings(ctx.workspace.id);
      if (!ai.ready) {
        return needs(ai.statusMessage ?? "AI is not configured for this workspace.");
      }
    }
    const required = manifest.requiresAnySecret ?? [];
    if (required.length > 0) {
      const values = await Promise.all(required.map((key) => ctx.secrets.get(key)));
      if (!values.some(Boolean)) {
        return needs(missingSecretsMessage(plugin, required));
      }
    }
    for (const check of plugin.statusChecks) {
      const result = await withDeadline(check({ ctx }), ctx.signal);
      if (!result.ready) {
        return needs(result.message ?? `${manifest.name} needs configuration.`);
      }
    }
    return READY;
  } catch (error) {
    console.error(`[plugins] readiness check of ${manifest.id} failed`, error);
    return needs(`Couldn't check whether ${manifest.name} is ready. Try again in a moment.`);
  }
};
