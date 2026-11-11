// Reads act as the plugin with the scope of whoever started the work. The agent API is the
// caller's: a job is the initiator's person's work, not the plugin's, and only an action may start
// one.
import type { AgentApi, PluginContext } from "@repo/plugin-sdk/server";

import { createPluginApis } from "../crm/plugin-apis";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { pluginWorkspace } from "../workspace/workspace-context";
import type { InstallationState } from "./installation-store";
import { effectiveSettings } from "./plugin-settings";
import type { LoadedPlugin } from "./registry";

export interface PluginContextOptions {
  agent: AgentApi;
  initiator: WorkspaceContext;
  installation: InstallationState;
  plugin: LoadedPlugin;
  signal: AbortSignal;
}

export const createPluginContext = (options: PluginContextOptions): PluginContext => {
  const { agent, initiator, installation, plugin, signal } = options;
  return {
    agent,
    ...createPluginApis(pluginWorkspace(plugin.manifest, initiator)),
    settings: effectiveSettings(plugin.manifest, installation.settings),
    signal,
  };
};
