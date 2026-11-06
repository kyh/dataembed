/**
 * The `PluginContext` every plugin entry point receives (action `execute`, job `step`, event
 * handlers, status checks, instructions), built per call and scoped to one workspace.
 *
 * - Writes act as the plugin (`actor: { type: "plugin" }`) with the scopes of whoever started
 *   the work, so an API key without `records:write` can't write through a plugin's action either.
 *   Event handlers are the exception: they start from an initiator with every scope (see
 *   `event-dispatch.ts`), since enabling a plugin authorizes its automations.
 * - `settings` are the workspace's, parsed with the manifest's schema (a stored value that no
 *   longer fits reads as its default); `secrets.get` decrypts the workspace's value, else reads
 *   the manifest's env fallback.
 * - `records` / `objects` are the record and metadata services, the same code path as the API,
 *   each call held to the access of the procedure doing the same work (`runs.start` to running
 *   an action's), with the plugin's scopes: this is where plugin code's access is checked. An
 *   object's rows are loaded once per context (see `crm/plugin-apis.ts`).
 * - `ai`, `web`, `kv`, `runs` and `log` reach the model factory, the guarded page fetch, plugin
 *   storage, the run engine and the run log (or the console outside a run).
 */
import type { Run, RunEvent } from "@repo/contract/plugin/plugin-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { WriteWarning } from "@repo/contract/record/record-schema";
import type { PluginContext } from "@repo/plugin-sdk/server";

import type { WorkspaceModel } from "../ai/model";
import { getWorkspaceModel } from "../ai/model";
import { createPluginApis } from "../crm/plugin-apis";
import { fetchPage } from "../web/fetch-page";
import { assertProcedureAccess, procedureAccess } from "../workspace/procedure-access";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { createWorkspaceContext } from "../workspace/workspace-context";
import type { InstallationState } from "./installation-store";
import { createPluginKv } from "./plugin-kv";
import { openPluginSecrets, resolvePluginSecret } from "./plugin-secrets";
import { effectiveSettings } from "./plugin-settings";
import type { LoadedPlugin } from "./registry";

export type RunLogLevel = RunEvent["level"];

/** One line of a run's log. */
interface RunLogEntry {
  level: RunLogLevel;
  message: string;
}

/** A run of a plugin job to start (`ctx.runs.start`, the run engine's `startRun`). */
export interface StartJobRequest {
  /** What started the run (an action id, `event:record.created`, …), shown on the run. */
  actionId: string;
  input: JsonObject;
  jobId: string;
  /**
   * Idempotency key: when the plugin already started a run with it in the workspace, that run is
   * returned and nothing starts (`run.key`, unique per plugin and workspace).
   */
  key?: string | null;
  /** The object the run works on (id or slug). */
  objectId?: string | null;
  pluginId: string;
  title: string;
  /** The initiator: its actor becomes `startedBy` and its scopes the run's. */
  workspace: WorkspaceContext;
}

export interface PluginContextOptions {
  /**
   * Who started the work: the workspace, the scopes the plugin acts with, the run's starter. For
   * actions it is the caller, scopes included; for event handlers it is the event's causer with
   * every scope (enabling a plugin authorizes its automations).
   */
  initiator: WorkspaceContext;
  /** The plugin's state in the workspace (its settings and secrets), as the caller loaded it. */
  installation: InstallationState;
  /** What started it, recorded on runs it starts (an action id, `event:record.created`, …). */
  origin: string;
  plugin: LoadedPlugin;
  /** The run being stepped; `ctx.log` writes to its log. Null outside the run engine. */
  run: { id: string; log: (level: RunLogLevel, message: string) => Promise<void> } | null;
  /** The step's or request's time budget. */
  signal: AbortSignal;
  startJob: (request: StartJobRequest) => Promise<Run>;
}

/**
 * `ctx.runs.start` is held to running a plugin action's access (`plugins:run`), like the records
 * and objects APIs to their procedures' (`crm/plugin-apis.ts`).
 */
const START_RUN_ACCESS = procedureAccess("plugins", "runAction");

/** The workspace context plugin writes run with: the plugin as actor, the initiator's scopes. */
const pluginWorkspace = (initiator: WorkspaceContext, plugin: LoadedPlugin) =>
  createWorkspaceContext({
    actor: { id: plugin.manifest.id, name: plugin.manifest.name, type: "plugin" },
    organizationId: initiator.organizationId,
    scopes: initiator.scopes,
  });

/** Values a context resolves on first use, at most once. */
interface ContextCache {
  model?: Promise<WorkspaceModel | null>;
  secrets?: Map<string, string>;
}

const consoleLog = (pluginId: string, level: RunLogLevel, message: string) => {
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
 * The run-log line for a write's warning: delayed bookkeeping lands by itself (`info`); field
 * values a concurrent delete dropped don't (`warn`).
 */
export const warningLogEntry = (warning: WriteWarning): RunLogEntry => {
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
  const { initiator, installation, plugin, run, signal } = options;
  const { manifest } = plugin;
  const { organizationId } = initiator;
  const writer = pluginWorkspace(initiator, plugin);
  const cache: ContextCache = {};
  const workspaceModel = async () => {
    cache.model ??= getWorkspaceModel(organizationId);
    return await cache.model;
  };
  const storedSecrets = () => {
    cache.secrets ??= openPluginSecrets(installation.secrets, organizationId, manifest.id);
    return cache.secrets;
  };
  const writeLog = async (level: RunLogLevel, message: string) => {
    if (!run) {
      consoleLog(manifest.id, level, message);
      return;
    }
    try {
      await run.log(level, message);
    } catch (error) {
      console.error(`[plugin:${manifest.id}] couldn't write to run ${run.id}`, error);
    }
  };
  const log = (level: RunLogLevel) => (message: string) => {
    void writeLog(level, message);
  };

  return {
    actor: writer.actor,
    ai: {
      model: async () => {
        const resolved = await workspaceModel();
        return resolved?.model ?? null;
      },
      modelId: async () => {
        const resolved = await workspaceModel();
        return resolved?.modelId ?? null;
      },
    },
    ...createPluginApis(writer, (warning) => {
      const entry = warningLogEntry(warning);
      log(entry.level)(entry.message);
    }),
    kv: createPluginKv(organizationId, manifest.id),
    log: { error: log("error"), info: log("info"), warn: log("warn") },
    pluginId: manifest.id,
    runs: {
      start: async ({ input, jobId, key, objectId, title }) => {
        assertProcedureAccess(writer, START_RUN_ACCESS);
        return await options.startJob({
          actionId: options.origin,
          input,
          jobId,
          key,
          objectId,
          pluginId: manifest.id,
          title,
          workspace: initiator,
        });
      },
    },
    secrets: {
      get: (key) => Promise.resolve(resolvePluginSecret(manifest, storedSecrets(), key)),
    },
    settings: effectiveSettings(manifest, installation.settings),
    signal,
    web: {
      fetchPage: (url, fetchOptions) =>
        fetchPage(url, { maxChars: fetchOptions?.maxChars, signal }),
    },
    workspace: { id: organizationId },
  };
};
