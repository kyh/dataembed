import type { PluginStatus } from "@repo/contract/plugin/plugin-schema";
import type { DbExecutor } from "@repo/db/drizzle-client";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";

import { agentUnavailableReason } from "../agent/availability.ts";
import { loadInstallations } from "./installation-store.ts";
import type { PluginRegistry } from "./registry.ts";
import { getPluginRegistry } from "./registry.ts";

/** Core ignores a stored value; readiness shows only once a plugin is on. */
export const pluginStatusOf = (
  manifest: Pick<PluginManifest, "requiresAi" | "tier">,
  enabled: boolean | null,
  aiUnavailable: string | null = agentUnavailableReason(),
) => {
  if (manifest.tier !== "core" && enabled === false) {
    return { state: "disabled" } satisfies PluginStatus;
  }

  const byDefault = manifest.tier === "core" || enabled === null;

  return (
    manifest.requiresAi === true && aiUnavailable !== null
      ? { byDefault, reason: aiUnavailable, state: "needs_configuration" }
      : { byDefault, state: "enabled" }
  ) satisfies PluginStatus;
};

/**
 * Why it can't be used, or null when it can: contributions, sessions and view types need it `on`,
 * actions need it `ready`.
 */
export const pluginRefusal = (
  manifest: Pick<PluginManifest, "id" | "name">,
  status: PluginStatus,
  needs: "on" | "ready",
) => {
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
  workspaceId: string,
  options: { executor?: DbExecutor; registry?: PluginRegistry } = {},
) => {
  const registry = options.registry ?? getPluginRegistry();
  const installationOf = await loadInstallations(workspaceId, options.executor);

  const refusal = (pluginId: string) => {
    const plugin = registry.plugins.get(pluginId);

    if (!plugin) {
      return `There is no plugin "${pluginId}" in this version.`;
    }

    const status = pluginStatusOf(plugin.manifest, installationOf(pluginId).enabled);

    return pluginRefusal(plugin.manifest, status, "on");
  };

  return { isOn: (pluginId) => refusal(pluginId) === null, refusal } satisfies PluginAvailability;
};
