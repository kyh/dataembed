/**
 * The `PluginContext` every plugin entry point receives (action `execute`, event handlers, status
 * checks, instructions), built per call and scoped to one workspace.
 *
 * - Writes act as the plugin (`actor: { type: "plugin" }`) with the scopes of whoever started
 *   the work, so an API key without `records:write` can't write through a plugin's action either.
 *   Event handlers are the exception: they start from an initiator with every scope (see
 *   `event-dispatch.ts`), since enabling a plugin authorizes its automations.
 * - `settings` are the workspace's, parsed with the manifest's schema (a stored value that no
 *   longer fits reads as its default); `secrets.get` decrypts the workspace's value, else reads
 *   the manifest's env fallback.
 * - `records` / `objects` are the record and metadata services, the same code path as the API,
 *   each call held to the access of the procedure doing the same work, with the plugin's scopes:
 *   this is where plugin code's access is checked. An object's rows are loaded once per context
 *   (see `crm/plugin-apis.ts`).
 * - `kv` and `log` reach plugin storage and the console.
 */
import type { WriteWarning } from "@repo/contract/record/record-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";

import { createPluginApis } from "../crm/plugin-apis";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import type { InstallationState } from "./installation-store";
import { createPluginKv } from "./plugin-kv";
import { openPluginSecrets, resolvePluginSecret } from "./plugin-secrets";
import { effectiveSettings } from "./plugin-settings";
import type { LoadedPlugin } from "./registry";

type LogLevel = "info" | "warn" | "error";

/** One line of a plugin's log. */
interface LogEntry {
  level: LogLevel;
  message: string;
}

export interface PluginContextOptions {
  /**
   * Who started the work: the workspace and the scopes the plugin acts with. For actions it is
   * the caller, scopes included; for event handlers it is the event's causer with every scope
   * (enabling a plugin authorizes its automations).
   */
  initiator: WorkspaceContext;
  /** The plugin's state in the workspace (its settings and secrets), as the caller loaded it. */
  installation: InstallationState;
  plugin: LoadedPlugin;
  /** The call's time budget. */
  signal: AbortSignal;
}

/** The workspace context plugin writes run with: the plugin as actor, the initiator's scopes. */
const pluginWorkspace = (initiator: WorkspaceContext, plugin: LoadedPlugin) =>
  createWorkspaceContext({
    actor: { id: plugin.manifest.id, name: plugin.manifest.name, type: "plugin" },
    organizationId: initiator.organizationId,
    scopes: initiator.scopes,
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

/**
 * The log line for a write's warning: delayed bookkeeping lands by itself (`info`); field values a
 * concurrent delete dropped don't (`warn`).
 */
export const warningLogEntry = (warning: WriteWarning): LogEntry => {
  const delayed = warning.code === "RECORDING_DELAYED";
  const attributes =
    warning.attributeIds.length > 0
      ? ` ${delayed ? "Attributes still being recorded" : "Attributes not kept"}: ${warning.attributeIds.join(", ")}.`
      : "";
  return {
    level: delayed ? "info" : "warn",
    message: `${warning.message} Records: ${warning.recordIds.join(", ")}.${attributes}`,
  };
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
    ...createPluginApis(writer, (warning) => {
      const entry = warningLogEntry(warning);
      log(entry.level)(entry.message);
    }),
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
