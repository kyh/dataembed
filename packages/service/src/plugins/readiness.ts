/**
 * Whether a plugin that is on can work in a workspace: the deployment's agent available
 * (`requiresAi`), at least one of its `requiresAnySecret` keys available (stored or env), and its
 * own `status.check`s. The first unmet requirement is the message. Only plugins that are on are
 * checked, and readiness never decides whether one is available (its sections stay and say what
 * is missing). A check that fails (it threw, or passed its deadline) is `transient`: nothing is
 * known to be missing.
 */
import type { PluginContext } from "@repo/plugin-sdk/server";

import { agentUnavailableReason } from "../agent/availability";
import { withDeadline } from "../deadline";
import type { LoadedPlugin } from "./registry";

export type PluginReadinessState =
  | { ready: true }
  | { message: string; ready: false; transient: boolean };

const READY: PluginReadinessState = { ready: true };

const needs = (message: string): PluginReadinessState => ({
  message,
  ready: false,
  transient: false,
});

const down = (message: string): PluginReadinessState => ({
  message,
  ready: false,
  transient: true,
});

const missingSecretsMessage = (plugin: LoadedPlugin, keys: readonly string[]) => {
  const labels = keys.map((key) => plugin.manifest.secrets[key]?.label ?? key);
  return `Add ${labels.length > 1 ? "one of: " : ""}${labels.join(", ")} to use ${plugin.manifest.name}.`;
};

/** Readiness, checked with a context of the workspace (the checks may read secrets). */
export const pluginReadiness = async (
  plugin: LoadedPlugin,
  ctx: PluginContext,
): Promise<PluginReadinessState> => {
  const { manifest } = plugin;
  try {
    const unavailable = manifest.requiresAi ? agentUnavailableReason() : null;
    if (unavailable) {
      return needs(unavailable);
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
    return down(`Couldn't check whether ${manifest.name} is ready. Try again in a moment.`);
  }
};
