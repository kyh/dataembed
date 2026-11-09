// Writes act as the plugin with the scope of whoever started the work, so a read-only API key can't
// write through a plugin either; event handlers start with a member's scope, since enabling a
// plugin authorizes its automations. `agent.startJob` runs as the initiator's person, not the
// plugin: the job is that person's work.
import type { PluginContext } from "@repo/plugin-sdk/server";

import { startJob } from "../agent/jobs";
import type { AgentRuntime } from "../agent/runtime";
import { deploymentAgentRuntime } from "../agent/runtime";
import { createPluginApis } from "../crm/plugin-apis";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import type { InstallationState } from "./installation-store";
import { createPluginKv } from "./plugin-kv";
import { openPluginSecrets, resolvePluginSecret } from "./plugin-secrets";
import { effectiveSettings } from "./plugin-settings";
import type { LoadedPlugin } from "./registry";

type LogLevel = "info" | "warn" | "error";

export interface PluginContextOptions {
  agents?: AgentRuntime | null;
  initiator: WorkspaceContext;
  installation: InstallationState;
  plugin: LoadedPlugin;
  signal: AbortSignal;
}

/** No higher than a member's: plugin code acts for nobody. */
const pluginWorkspace = (initiator: WorkspaceContext, plugin: LoadedPlugin) =>
  createWorkspaceContext({
    actor: { id: plugin.manifest.id, name: plugin.manifest.name, type: "plugin" },
    organizationId: initiator.organizationId,
    scope: initiator.scope,
  });

interface ContextCache {
  secrets?: Map<string, string>;
}

const consoleLog = (pluginId: string, level: LogLevel, message: string) => {
  const line = `[plugin:${pluginId}] ${message}`;
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
};

export const createPluginContext = (options: PluginContextOptions): PluginContext => {
  const { initiator, installation, plugin, signal } = options;
  const { manifest } = plugin;
  const { organizationId } = initiator;
  const writer = pluginWorkspace(initiator, plugin);
  const cache: ContextCache = {};
  const storedSecrets = () => {
    cache.secrets ??= openPluginSecrets(installation.secrets, organizationId, manifest.id);
    return cache.secrets;
  };
  const log = (level: LogLevel) => (message: string) => {
    consoleLog(manifest.id, level, message);
  };

  return {
    actor: writer.actor,
    agent: {
      startJob: (request) =>
        startJob(
          options.agents === undefined ? deploymentAgentRuntime() : options.agents,
          initiator,
          request,
        ),
    },
    ...createPluginApis(writer),
    kv: createPluginKv(organizationId, manifest.id),
    log: { error: log("error"), info: log("info"), warn: log("warn") },
    pluginId: manifest.id,
    secrets: {
      get: (key) => Promise.resolve(resolvePluginSecret(manifest, storedSecrets(), key)),
    },
    settings: effectiveSettings(manifest, installation.settings),
    signal,
    workspace: { id: organizationId },
  };
};
