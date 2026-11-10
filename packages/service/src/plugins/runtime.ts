import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  ActionResult,
  BundledPluginInfo,
  PluginActionInfo,
  RunActionInput,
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
import { resolveActionTarget } from "./action-target";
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
import { applySettingsUpdate } from "./plugin-settings";
import { unreadyReason } from "./readiness";
import type { LoadedPlugin, PluginRegistry, RegisteredAction, RegistryOptions } from "./registry";
import { registryOf } from "./registry";

/** Inside the 60 s an MCP client waits by default, so it fails here before a client retries it. */
const ACTION_TIMEOUT_MS = 40_000;
const ACTION_TIMEOUT_MESSAGE =
  "It took longer than 40 seconds and was stopped. It may have partly run: check what it changed before running it again.";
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

export const listPlugins = async (
  workspace: WorkspaceContext,
  options: RegistryOptions = {},
): Promise<BundledPluginInfo[]> => {
  const registry = registryOf(options);
  const installationOf = await loadInstallations(workspace.organizationId);
  return [...registry.plugins.values()].map((plugin) =>
    toPluginInfo({ installation: installationOf(plugin.manifest.id), plugin, registry }),
  );
};

export const getPluginInfo = async (
  workspace: WorkspaceContext,
  pluginId: string,
  options: RegistryOptions = {},
): Promise<BundledPluginInfo> => {
  const registry = registryOf(options);
  const plugin = requirePlugin(registry, pluginId);
  const installation = await loadInstallation(workspace.organizationId, pluginId);
  return toPluginInfo({ installation, plugin, registry });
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
      action.requires.every((write) => on.object.writeAccess[write].allowed) &&
      (action.attributeTypes.length === 0 ||
        on.attributes.some((attribute) => action.attributeTypes.includes(attribute.type)))
    );
  });

/** Installations are read once per call, however many targets. */
export const listPluginActionsByTarget = async (
  workspace: WorkspaceContext,
  targets: readonly (OfferedOn | null)[],
  options: RegistryOptions = {},
): Promise<PluginActionInfo[][]> => {
  const installationOf = await loadInstallations(workspace.organizationId);
  const runnable = [...registryOf(options).plugins.values()].filter(
    ({ manifest }) =>
      isEnabled(manifest, installationOf(manifest.id)) && unreadyReason(manifest) === null,
  );
  return targets.map((on) =>
    runnable.flatMap((plugin) => offeredActions(workspace, plugin, on).map(toActionInfo)),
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
  const unready = unreadyReason(plugin.manifest);
  if (unready !== null) {
    throw new ORPCError("PRECONDITION_FAILED", { message: unready });
  }
  return { installation, options, plugin, workspace };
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
  const registry = registryOf(options);
  const plugin = requirePlugin(registry, input.pluginId);
  if (plugin.manifest.tier === "core") {
    throw badRequest(`${plugin.manifest.name} is built in and always on.`);
  }
  const installation = await db.transaction(async (tx) => {
    const state = await lockInstallation(tx, workspace.organizationId, input.pluginId);
    const next = { ...state, enabled: input.enabled };
    await saveInstallation(tx, workspace.organizationId, plugin.manifest.id, next);
    return next;
  });
  return toPluginInfo({ installation, plugin, registry });
};

export const updatePluginSettings = async (
  workspace: WorkspaceContext,
  input: UpdatePluginSettingsInput,
  options: RegistryOptions = {},
): Promise<BundledPluginInfo> => {
  const { organizationId } = workspace;
  const registry = registryOf(options);
  const plugin = requirePlugin(registry, input.pluginId);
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
  return toPluginInfo({ installation, plugin, registry });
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
