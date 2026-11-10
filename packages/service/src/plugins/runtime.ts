import type { ActionPlace } from "@repo/contract/plugin/action-offer";
import { actionOfferProblem } from "@repo/contract/plugin/action-offer";
import type {
  ActionResult,
  BundledPluginInfo,
  PluginActionInfo,
  RunActionInput,
  UpdatePluginSettingsInput,
} from "@repo/contract/plugin/plugin-schema";
import { truncate } from "@repo/contract/text";
import { db } from "@repo/db/drizzle-client";
import type { AgentApi } from "@repo/plugin-sdk/server";

import { toCrmObject } from "../crm/dto";
import { badRequest, forbidden, notFound, preconditionFailed } from "../crm/errors";
import { loadObjectSchema } from "../crm/metadata";
import { withDeadline } from "../deadline";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { resolveActionTarget } from "./action-target";
import { pluginRefusal, pluginStatusOf } from "./availability";
import { createPluginContext } from "./context";
import type { InstallationState } from "./installation-store";
import {
  loadInstallation,
  loadInstallations,
  lockInstallation,
  saveInstallation,
} from "./installation-store";
import { toActionInfo, toPluginInfo } from "./plugin-info";
import { pluginFailureMessage, toPluginClientError } from "./plugin-errors";
import { applySettingsUpdate } from "./plugin-settings";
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

/** Instructions are read as every agent session starts: a job started there would start more. */
const NO_JOBS: AgentApi = {
  startJob: () => Promise.reject(forbidden("Only an action can start a job.")),
};

const requestContext = (call: RequestCall, timeoutMs: number, agent: AgentApi) =>
  createPluginContext({
    agent,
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

/** Anyone but a person signed in runs only the actions offered to agents. */
const offeredTo = (workspace: WorkspaceContext, action: RegisteredAction) =>
  workspace.actor.type === "user" || action.agent;

/** Listed exactly where running would admit it (`actionOfferProblem`). */
const offeredActions = (
  workspace: WorkspaceContext,
  plugin: LoadedPlugin,
  on: ActionPlace | null,
) =>
  [...plugin.actions.values()].filter(
    (action) =>
      offeredTo(workspace, action) &&
      (on === null ? action.target === "workspace" : actionOfferProblem(action, on) === null),
  );

/** Installations are read once per call, however many targets. */
export const listPluginActionsByTarget = async (
  workspace: WorkspaceContext,
  targets: readonly (ActionPlace | null)[],
  options: RegistryOptions = {},
): Promise<PluginActionInfo[][]> => {
  const installationOf = await loadInstallations(workspace.organizationId);
  const runnable = [...registryOf(options).plugins.values()].filter(
    ({ manifest }) =>
      pluginStatusOf(manifest, installationOf(manifest.id).enabled).state === "enabled",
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
  const { manifest } = plugin;
  const installation = await loadInstallation(workspace.organizationId, manifest.id);
  const refusal = pluginRefusal(manifest, pluginStatusOf(manifest, installation.enabled), "ready");
  if (refusal !== null) {
    throw preconditionFailed(refusal);
  }
  return { installation, options, plugin, workspace };
};

/** `agent` starts the action's jobs as `workspace`'s person. */
export const runPluginAction = async (
  workspace: WorkspaceContext,
  input: RunActionInput,
  agent: AgentApi,
  options: RegistryOptions = {},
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
  const ctx = requestContext(call, ACTION_TIMEOUT_MS, agent);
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
      if (pluginStatusOf(plugin.manifest, installation.enabled).state === "disabled") {
        return null;
      }
      try {
        const ctx = requestContext(
          { installation, options, plugin, workspace },
          INSTRUCTIONS_TIMEOUT_MS,
          NO_JOBS,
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
