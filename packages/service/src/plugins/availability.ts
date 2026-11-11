// What `plugin_installation.enabled` means, and the one refusal every caller gives a plugin that
// can't be used. Readiness never hides a contribution: its sections stay and say what is missing;
// only actions need a plugin ready.
import type { PluginStatus } from "@repo/contract/plugin/plugin-schema";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";

import { agentUnavailableReason } from "../agent/availability";
import type { DbExecutor } from "../crm/db-executor";
import { loadInstallations } from "./installation-store";
import type { PluginRegistry } from "./registry";
import { getPluginRegistry } from "./registry";

/** Core ignores a stored value; readiness shows only once a plugin is on. */
export const pluginStatusOf = (
  manifest: Pick<PluginManifest, "requiresAi" | "tier">,
  enabled: boolean | null,
  aiUnavailable: string | null = agentUnavailableReason(),
): PluginStatus => {
  if (manifest.tier !== "core" && enabled === false) {
    return { state: "disabled" };
  }
  const byDefault = manifest.tier === "core" || enabled === null;
  return manifest.requiresAi && aiUnavailable !== null
    ? { byDefault, reason: aiUnavailable, state: "needs_configuration" }
    : { byDefault, state: "enabled" };
};

/**
 * Why it can't be used, or null when it can: contributions, sessions and view types need it `on`,
 * actions need it `ready`.
 */
export const pluginRefusal = (
  manifest: Pick<PluginManifest, "id" | "name">,
  status: PluginStatus,
  needs: "on" | "ready",
): string | null => {
  switch (status.state) {
    case "disabled": {
      return `The ${manifest.name} plugin (${manifest.id}) is turned off in this workspace: an admin can turn it on in Settings → Plugins.`;
    }
    case "needs_configuration": {
      return needs === "ready" ? status.reason : null;
    }
    case "enabled": {
      return null;
    }
    default: {
      return status satisfies never;
    }
  }
};

export interface PluginAvailability {
  /** False for an id this version doesn't ship. */
  isOn: (pluginId: string) => boolean;
  /** Why it isn't on, or null when it is. */
  refusal: (pluginId: string) => string | null;
}

/** One read of the workspace's installations answers for every plugin. */
export const loadPluginAvailability = async (
  organizationId: string,
  options: { executor?: DbExecutor; registry?: PluginRegistry } = {},
): Promise<PluginAvailability> => {
  const registry = options.registry ?? getPluginRegistry();
  const installationOf = await loadInstallations(organizationId, options.executor);
  const refusal = (pluginId: string) => {
    const plugin = registry.plugins.get(pluginId);
    if (!plugin) {
      return `There is no plugin "${pluginId}" in this version.`;
    }
    const status = pluginStatusOf(plugin.manifest, installationOf(pluginId).enabled);
    return pluginRefusal(plugin.manifest, status, "on");
  };
  return { isOn: (pluginId) => refusal(pluginId) === null, refusal };
};
