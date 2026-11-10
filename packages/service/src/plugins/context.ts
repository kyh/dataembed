// Writes act as the plugin with the scope of whoever started the work, so a read-only API key can't
// write through a plugin either. The agent API is the caller's: a job is the initiator's person's
// work, not the plugin's, and only an action may start one.
import type { AgentApi, PluginContext } from "@repo/plugin-sdk/server";

import { createPluginApis } from "../crm/plugin-apis";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import type { InstallationState } from "./installation-store";
import { effectiveSettings } from "./plugin-settings";
import type { LoadedPlugin } from "./registry";

type LogLevel = "info" | "warn" | "error";

export interface PluginContextOptions {
  agent: AgentApi;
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
  const { agent, initiator, installation, plugin, signal } = options;
  const { manifest } = plugin;
  const writer = pluginWorkspace(initiator, plugin);
  const log = (level: LogLevel) => (message: string) => {
    consoleLog(manifest.id, level, message);
  };

  return {
    actor: writer.actor,
    agent,
    ...createPluginApis(writer),
    log: { error: log("error"), info: log("info"), warn: log("warn") },
    pluginId: manifest.id,
    settings: effectiveSettings(manifest, installation.settings),
    signal,
    workspace: { id: initiator.organizationId },
  };
};
