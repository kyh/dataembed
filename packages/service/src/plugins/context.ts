/**
 * The `PluginContext` every plugin entry point receives (action `execute`, event handlers, status
 * checks, instructions), built per call and scoped to one workspace.
 *
 * - Writes act as the plugin (`actor: { type: "plugin" }`) with the scope of whoever started
 *   the work, so a read-only API key can't write through a plugin either. Event handlers are the
 *   exception: they start from an initiator with a member's scope (see `event-dispatch.ts`),
 *   since enabling a plugin authorizes its automations.
 * - `settings` are the workspace's, parsed with the manifest's schema (a stored value that no
 *   longer fits reads as its default); `secrets.get` decrypts the workspace's value, else reads
 *   the manifest's env fallback.
 * - `records` / `objects` are the record and metadata services, the same code path as the API,
 *   each call held to the access of the procedure doing the same work, with the plugin's scope:
 *   this is where plugin code's access is checked. An object's rows are loaded once per context
 *   (see `crm/plugin-apis.ts`).
 * - `kv` and `log` reach plugin storage and the console.
 * - `agent.startJob` starts a job for the initiator's person, with the initiator's scope
 *   (`agent/jobs.ts`), not the plugin's: the job is that person's work.
 */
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
  /** The runtime jobs start with; the deployment's when absent (a test passes a fake). */
  agents?: AgentRuntime | null;
  /**
   * Who started the work: the workspace and the scope the plugin acts with. For actions it is
   * the caller, scope included; for event handlers it is the event's causer with a member's scope
   * (enabling a plugin authorizes its automations).
   */
  initiator: WorkspaceContext;
  /** The plugin's state in the workspace (its settings and secrets), as the caller loaded it. */
  installation: InstallationState;
  plugin: LoadedPlugin;
  /** The call's time budget. */
  signal: AbortSignal;
}

/**
 * The workspace context plugin writes run with: the plugin as actor, the initiator's scope (no
 * higher than a member's: plugin code acts for nobody).
 */
const pluginWorkspace = (initiator: WorkspaceContext, plugin: LoadedPlugin) =>
  createWorkspaceContext({
    actor: { id: plugin.manifest.id, name: plugin.manifest.name, type: "plugin" },
    organizationId: initiator.organizationId,
    scope: initiator.scope,
  });

/** Values a context resolves on first use, at most once. */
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

/** Builds a plugin's context for one call. */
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
