import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  ActionResult,
  BundledPluginInfo,
  PluginActionInfo,
  RunActionInput,
  SetPluginSecretsInput,
  UpdatePluginSettingsInput,
} from "@repo/contract/plugin/plugin-schema";
import { truncate } from "@repo/contract/text";
import { db } from "@repo/db/drizzle-client";
import { ORPCError } from "@orpc/server";

import { toCrmObject } from "../crm/dto";
import { badRequest, forbidden, notFound } from "../crm/errors";
import { loadObjectSchema } from "../crm/metadata";
import { withDeadline } from "../deadline";
import type { AgentRuntime } from "../agent/runtime";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { missingCapability, resolveActionTarget } from "./action-target";
import { createPluginContext } from "./context";
import type { InstallationState } from "./installation-store";
import {
  isEnabled,
  loadInstallation,
  loadInstallations,
  lockInstallation,
  saveInstallation,
} from "./installation-store";
import { toActionInfo, toPluginInfo } from "./plugin-info";
import { pluginFailureMessage, toPluginClientError } from "./plugin-errors";
import { applySecretsUpdate, openPluginSecrets, sealPluginSecrets } from "./plugin-secrets";
import { applySettingsUpdate } from "./plugin-settings";
import type { PluginReadinessState } from "./readiness";
import { pluginReadiness } from "./readiness";
import type { LoadedPlugin, PluginRegistry, RegisteredAction, RegistryOptions } from "./registry";
import { registryOf } from "./registry";

/** Inside the 60 s an MCP client waits by default, so it fails here before a client retries it. */
const ACTION_TIMEOUT_MS = 40_000;
const ACTION_TIMEOUT_MESSAGE =
  "It took longer than 40 seconds and was stopped. It may have partly run: check what it changed before running it again.";
const STATUS_TIMEOUT_MS = 10_000;
const INSTRUCTIONS_TIMEOUT_MS = 5000;
const MAX_INSTRUCTION_CHARS = 4000;

const requirePlugin = (registry: PluginRegistry, pluginId: string) => {
  const plugin = registry.plugins.get(pluginId);
  if (!plugin) {
    throw notFound(`No plugin "${pluginId}".`);
  }
  return plugin;
};

interface RequestCall {
  installation: InstallationState;
  options: RegistryOptions;
  plugin: LoadedPlugin;
  workspace: WorkspaceContext;
}

const requestContext = (call: RequestCall, timeoutMs: number, agents?: AgentRuntime | null) =>
  createPluginContext({
    agents,
    initiator: call.workspace,
    installation: call.installation,
    plugin: call.plugin,
    signal: AbortSignal.timeout(timeoutMs),
  });

const readinessOf = (call: RequestCall) =>
  pluginReadiness(call.plugin, requestContext(call, STATUS_TIMEOUT_MS));

const infoOf = async (call: RequestCall) =>
  toPluginInfo({
    installation: call.installation,
    organizationId: call.workspace.organizationId,
    plugin: call.plugin,
    readiness: isEnabled(call.plugin.manifest, call.installation) ? await readinessOf(call) : null,
    registry: registryOf(call.options),
  });

export const listPlugins = async (
  workspace: WorkspaceContext,
  options: RegistryOptions = {},
): Promise<BundledPluginInfo[]> => {
  const installationOf = await loadInstallations(workspace.organizationId);
  return Promise.all(
    [...registryOf(options).plugins.values()].map((plugin) =>
      infoOf({ installation: installationOf(plugin.manifest.id), options, plugin, workspace }),
    ),
  );
};

export const getPluginInfo = async (
  workspace: WorkspaceContext,
  pluginId: string,
  options: RegistryOptions = {},
): Promise<BundledPluginInfo> => {
  const plugin = requirePlugin(registryOf(options), pluginId);
  const installation = await loadInstallation(workspace.organizationId, pluginId);
  return infoOf({ installation, options, plugin, workspace });
};

interface OfferedOn {
  attributes: readonly { type: string }[];
  object: CrmObject;
}

/** Anyone but a person signed in runs only the actions offered to agents. */
const offeredTo = (workspace: WorkspaceContext, action: RegisteredAction) =>
  workspace.actor.type === "user" || action.agent;

const offeredActions = (workspace: WorkspaceContext, plugin: LoadedPlugin, on: OfferedOn | null) =>
  [...plugin.actions.values()].filter((action) => {
    if (!offeredTo(workspace, action)) {
      return false;
    }
    if (!on) {
      return action.target === "workspace";
    }
    return (
      action.target !== "workspace" &&
      missingCapability(action, on.object) === null &&
      (action.attributeTypes.length === 0 ||
        on.attributes.some((attribute) => action.attributeTypes.includes(attribute.type)))
    );
  });

/**
 * A plugin whose readiness check failed keeps its actions: nothing is known to be missing.
 * Installations and readiness are read once per call, however many targets.
 */
export const listPluginActionsByTarget = async (
  workspace: WorkspaceContext,
  targets: readonly (OfferedOn | null)[],
  options: RegistryOptions = {},
): Promise<PluginActionInfo[][]> => {
  const plugins = [...registryOf(options).plugins.values()];
  const installationOf = await loadInstallations(workspace.organizationId);
  const readiness = new Map<string, Promise<PluginReadinessState>>();
  const readinessOnce = (plugin: LoadedPlugin) => {
    const known = readiness.get(plugin.manifest.id);
    if (known) {
      return known;
    }
    const installation = installationOf(plugin.manifest.id);
    const checked = readinessOf({ installation, options, plugin, workspace });
    readiness.set(plugin.manifest.id, checked);
    return checked;
  };
  return await Promise.all(
    targets.map(async (on) => {
      const perPlugin = await Promise.all(
        plugins.map(async (plugin) => {
          const actions = offeredActions(workspace, plugin, on);
          if (
            actions.length === 0 ||
            !isEnabled(plugin.manifest, installationOf(plugin.manifest.id))
          ) {
            return [];
          }
          const state = await readinessOnce(plugin);
          return state.ready || state.transient ? actions.map(toActionInfo) : [];
        }),
      );
      return perPlugin.flat();
    }),
  );
};

export const listPluginActions = async (
  workspace: WorkspaceContext,
  input: { object?: string },
  options: RegistryOptions = {},
): Promise<PluginActionInfo[]> => {
  const schema = input.object
    ? await loadObjectSchema(db, workspace.organizationId, input.object)
    : null;
  const on = schema && {
    attributes: schema.attributes,
    object: toCrmObject(schema.object, schema.dataSource),
  };
  const [actions = []] = await listPluginActionsByTarget(workspace, [on], options);
  return actions;
};

const requireUsable = async (
  workspace: WorkspaceContext,
  plugin: LoadedPlugin,
  options: RegistryOptions,
): Promise<RequestCall> => {
  const { name } = plugin.manifest;
  const installation = await loadInstallation(workspace.organizationId, plugin.manifest.id);
  if (!isEnabled(plugin.manifest, installation)) {
    throw new ORPCError("PRECONDITION_FAILED", {
      message: `${name} is turned off for this workspace. Turn it on in Settings → Plugins.`,
    });
  }
  const call = { installation, options, plugin, workspace };
  const readiness = await readinessOf(call);
  if (!readiness.ready) {
    throw new ORPCError(readiness.transient ? "SERVICE_UNAVAILABLE" : "PRECONDITION_FAILED", {
      message: readiness.message,
    });
  }
  return call;
};

export interface ActionRunOptions extends RegistryOptions {
  agents?: AgentRuntime | null;
}

export const runPluginAction = async (
  workspace: WorkspaceContext,
  input: RunActionInput,
  options: ActionRunOptions = {},
): Promise<ActionResult> => {
  const plugin = requirePlugin(registryOf(options), input.pluginId);
  const action = plugin.actions.get(input.actionId);
  if (!action) {
    throw notFound(`${plugin.manifest.name} has no action "${input.actionId}".`);
  }
  if (!offeredTo(workspace, action)) {
    throw forbidden(`"${action.title}" can only be run from the app, not by an agent.`);
  }
  const call = await requireUsable(workspace, plugin, options);
  const execute = action.prepare(input.input);
  const target = await resolveActionTarget(workspace, action, input.target);
  const ctx = requestContext(call, ACTION_TIMEOUT_MS, options.agents);
  try {
    const outcome = await withDeadline(execute({ ctx, target }), ctx.signal, {
      message: ACTION_TIMEOUT_MESSAGE,
    });
    return outcome.kind === "job"
      ? { job: outcome.job, kind: "job", message: outcome.message ?? null }
      : { data: outcome.data ?? null, kind: "result", message: outcome.message ?? null };
  } catch (error) {
    throw toPluginClientError(error, plugin.manifest.name);
  }
};

/** Stored, so from then on it no longer follows its tier's default. A core plugin refuses. */
export const setPluginEnabled = async (
  workspace: WorkspaceContext,
  input: { enabled: boolean; pluginId: string },
  options: RegistryOptions = {},
): Promise<BundledPluginInfo> => {
  const plugin = requirePlugin(registryOf(options), input.pluginId);
  if (plugin.manifest.tier === "core") {
    throw badRequest(`${plugin.manifest.name} is built in and always on.`);
  }
  const installation = await db.transaction(async (tx) => {
    const state = await lockInstallation(tx, workspace.organizationId, input.pluginId);
    const next = { ...state, enabled: input.enabled };
    await saveInstallation(tx, workspace.organizationId, plugin.manifest.id, next);
    return next;
  });
  return infoOf({ installation, options, plugin, workspace });
};

export const updatePluginSettings = async (
  workspace: WorkspaceContext,
  input: UpdatePluginSettingsInput,
  options: RegistryOptions = {},
): Promise<BundledPluginInfo> => {
  const { organizationId } = workspace;
  const plugin = requirePlugin(registryOf(options), input.pluginId);
  const { manifest } = plugin;
  const installation = await db.transaction(async (tx) => {
    const state = await lockInstallation(tx, organizationId, manifest.id);
    const next = {
      ...state,
      settings: applySettingsUpdate(manifest, state.settings, input.settings),
    };
    await saveInstallation(tx, organizationId, manifest.id, next);
    return next;
  });
  return infoOf({ installation, options, plugin, workspace });
};

export const setPluginSecrets = async (
  workspace: WorkspaceContext,
  input: SetPluginSecretsInput,
  options: RegistryOptions = {},
): Promise<BundledPluginInfo> => {
  const { organizationId } = workspace;
  const plugin = requirePlugin(registryOf(options), input.pluginId);
  const { manifest } = plugin;
  const installation = await db.transaction(async (tx) => {
    const state = await lockInstallation(tx, organizationId, manifest.id);
    const secrets = sealPluginSecrets(
      applySecretsUpdate(
        manifest,
        openPluginSecrets(state.secrets, organizationId, manifest.id),
        input.secrets,
      ),
      organizationId,
      manifest.id,
    );
    const next = { ...state, secrets };
    await saveInstallation(tx, organizationId, manifest.id, next);
    return next;
  });
  return infoOf({ installation, options, plugin, workspace });
};

/** A failing contribution is skipped. */
export const collectPluginInstructions = async (
  workspace: WorkspaceContext,
  options: RegistryOptions = {},
): Promise<string> => {
  const plugins = [...registryOf(options).plugins.values()].filter(
    (plugin) => plugin.instructions.length > 0,
  );
  const installationOf = await loadInstallations(workspace.organizationId);
  const sections = await Promise.all(
    plugins.map(async (plugin) => {
      const installation = installationOf(plugin.manifest.id);
      if (!isEnabled(plugin.manifest, installation)) {
        return null;
      }
      try {
        const ctx = requestContext(
          { installation, options, plugin, workspace },
          INSTRUCTIONS_TIMEOUT_MS,
        );
        const parts = await withDeadline(
          Promise.all(plugin.instructions.map((contribute) => contribute({ ctx }))),
          ctx.signal,
        );
        const text = parts.filter(Boolean).join("\n\n").trim();
        return text
          ? `## ${plugin.manifest.name}\n\n${truncate(text, MAX_INSTRUCTION_CHARS)}`
          : null;
      } catch (error) {
        console.error(
          `[plugins] ${plugin.manifest.id} instructions failed: ${pluginFailureMessage(error)}`,
        );
        return null;
      }
    }),
  );
  return sections.filter(Boolean).join("\n\n");
};
