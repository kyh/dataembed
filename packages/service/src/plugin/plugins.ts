import type { ActionPlace } from "@repo/contract/action/action-offer";
import { actionOfferProblem } from "@repo/contract/action/action-offer";
import type { ActionResult, RunActionInput } from "@repo/contract/action/action-schema";
import type { UpdatePluginSettingsInput } from "@repo/contract/plugin/plugin-schema";
import { db } from "@repo/db/drizzle-client";
import type { AgentApi } from "@repo/plugin-sdk/server";
import pTimeout from "p-timeout";

import { badRequest, notFound, preconditionFailed } from "../errors.ts";
import { loadObjectSchema } from "../object/metadata.ts";
import { toCrmObject } from "../object/object-dto.ts";
import { hasScope } from "../workspace/procedure-access.ts";
import type { WorkspaceContext } from "../workspace/workspace-context.ts";
import { pluginWorkspace } from "../workspace/workspace-context.ts";
import { resolveActionTarget } from "./action-target.ts";
import { pluginRefusal, pluginStatusOf } from "./availability.ts";
import type { InstallationState } from "./installation-store.ts";
import { loadInstallation, loadInstallations, updateInstallation } from "./installation-store.ts";
import { createPluginApis } from "./plugin-apis.ts";
import { toPluginClientError } from "./plugin-errors.ts";
import { applySettingsUpdate, effectiveSettings } from "./plugin-settings.ts";
import { toActionSummary, toPluginSummary } from "./plugin-summary.ts";
import type { LoadedPlugin, PluginRegistry, RegistryOptions } from "./registry.ts";
import { registryOf } from "./registry.ts";
import { listWorkspaceActionsByTarget } from "./workspace-actions.ts";

const ACTION_TIMEOUT_MS = 40_000;

const ACTION_TIMEOUT_MESSAGE =
  "It took longer than 40 seconds and was stopped. It may have partly run: check what it changed before running it again.";

const requirePlugin = (registry: PluginRegistry, pluginId: string) => {
  const plugin = registry.plugins.get(pluginId);

  if (!plugin) {
    throw notFound(`No plugin "${pluginId}".`);
  }

  return plugin;
};

const requestContext = (
  workspace: WorkspaceContext,
  { manifest }: LoadedPlugin,
  installation: InstallationState,
  agent: AgentApi,
) => ({
  agent,
  ...createPluginApis(pluginWorkspace(manifest, workspace)),
  settings: effectiveSettings(manifest, installation.settings),
});

export const listPlugins = async (workspace: WorkspaceContext, options: RegistryOptions = {}) => {
  const registry = registryOf(options);
  const installationOf = await loadInstallations(workspace.workspaceId);

  return [...registry.plugins.values()].map((plugin) =>
    toPluginSummary({ installation: installationOf(plugin.manifest.id), plugin, registry }),
  );
};

export const getPlugin = async (
  workspace: WorkspaceContext,
  pluginId: string,
  options: RegistryOptions = {},
) => {
  const registry = registryOf(options);
  const plugin = requirePlugin(registry, pluginId);
  const installation = await loadInstallation(workspace.workspaceId, pluginId);

  return toPluginSummary({ installation, plugin, registry });
};

const offeredActions = (plugin: LoadedPlugin, on: ActionPlace | null) =>
  [...plugin.actions.values()].filter((action) =>
    on === null ? action.target === "workspace" : actionOfferProblem(action, on) === null,
  );

/** Installations are read once per call, however many targets. */
export const listPluginActionsByTarget = async (
  workspace: WorkspaceContext,
  targets: readonly ({ object: ActionPlace["object"] & { slug: string } } | null)[],
  options: RegistryOptions = {},
) => {
  const [installationOf, workspaceActions] = await Promise.all([
    loadInstallations(workspace.workspaceId),
    listWorkspaceActionsByTarget(workspace, targets),
  ]);

  const runnable = [...registryOf(options).plugins.values()].filter(
    ({ manifest }) =>
      pluginStatusOf(manifest, installationOf(manifest.id).enabled).state === "enabled",
  );

  return targets.map((on, index) => [
    ...runnable.flatMap((plugin) => offeredActions(plugin, on).map(toActionSummary)),
    ...(workspaceActions[index] ?? []),
  ]);
};

export const listPluginActions = async (
  workspace: WorkspaceContext,
  input: { object?: string },
  options: RegistryOptions = {},
) => {
  if (!hasScope(workspace, "write")) {
    return [];
  }

  const schema =
    input.object !== undefined && input.object !== ""
      ? await loadObjectSchema(db, workspace.workspaceId, input.object)
      : null;

  const on = schema && { object: toCrmObject(schema.object, schema.dataSource) };
  const [actions = []] = await listPluginActionsByTarget(workspace, [on], options);

  return actions;
};

const requireUsable = async (workspace: WorkspaceContext, { manifest }: LoadedPlugin) => {
  const installation = await loadInstallation(workspace.workspaceId, manifest.id);
  const refusal = pluginRefusal(manifest, pluginStatusOf(manifest, installation.enabled), "ready");

  if (refusal !== null) {
    throw preconditionFailed(refusal);
  }

  return installation;
};

/** `agent` starts the action's jobs as `workspace`'s person. */
export const runPluginAction = async (
  workspace: WorkspaceContext,
  input: RunActionInput,
  agent: AgentApi,
  options: RegistryOptions = {},
) => {
  const plugin = requirePlugin(registryOf(options), input.pluginId);
  const action = plugin.actions.get(input.actionId);

  if (!action) {
    throw notFound(`${plugin.manifest.name} has no action "${input.actionId}".`);
  }

  const installation = await requireUsable(workspace, plugin);
  const execute = action.prepare(input.input);
  const target = await resolveActionTarget(workspace, action, input.target);
  const ctx = requestContext(workspace, plugin, installation, agent);

  try {
    const outcome = await pTimeout(execute({ ctx, target }), {
      message: ACTION_TIMEOUT_MESSAGE,
      milliseconds: ACTION_TIMEOUT_MS,
    });

    return (
      outcome.kind === "job"
        ? { job: outcome.job, kind: "job", message: outcome.message ?? null }
        : { data: outcome.data ?? null, kind: "result", message: outcome.message ?? null }
    ) satisfies ActionResult;
  } catch (error) {
    throw toPluginClientError(error, plugin.manifest.name);
  }
};

/** Stored, so from then on it no longer follows its tier's default. A core plugin refuses. */
export const setPluginEnabled = async (
  workspace: WorkspaceContext,
  input: { enabled: boolean; pluginId: string },
  options: RegistryOptions = {},
) => {
  const registry = registryOf(options);
  const plugin = requirePlugin(registry, input.pluginId);

  if (plugin.manifest.tier === "core") {
    throw badRequest(`${plugin.manifest.name} is a core plugin, always on.`);
  }

  const installation = await updateInstallation(
    workspace.workspaceId,
    plugin.manifest.id,
    (state) => ({ ...state, enabled: input.enabled }),
  );

  return toPluginSummary({ installation, plugin, registry });
};

export const updatePluginSettings = async (
  workspace: WorkspaceContext,
  input: UpdatePluginSettingsInput,
  options: RegistryOptions = {},
) => {
  const registry = registryOf(options);
  const plugin = requirePlugin(registry, input.pluginId);
  const { manifest } = plugin;

  const installation = await updateInstallation(workspace.workspaceId, manifest.id, (state) => ({
    ...state,
    settings: applySettingsUpdate(manifest, state.settings, input.settings),
  }));

  return toPluginSummary({ installation, plugin, registry });
};
