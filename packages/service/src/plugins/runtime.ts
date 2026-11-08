/**
 * The plugin runtime: what the plugins API and MCP call to browse, configure and run plugins in a
 * workspace.
 *
 * - Browsing (`listPlugins`, `getPluginInfo`, `listPluginActions`) needs the read scope.
 * - Running (`runPluginAction`) needs write (the procedure's access, checked by the router); the
 *   plugin must be enabled and ready, the input valid for the action's schema, the action offered
 *   to the caller (agents only run the actions their plugin offers to agents), and plugin code
 *   then acts with the caller's scope (see `context.ts`).
 * - Configuring (`setPluginEnabled`, `updatePluginSettings`, `setPluginSecrets`) is for owners and
 *   admins (the procedures' access).
 *
 * Every function takes an optional registry (tests run their own plugins); the default is the
 * app's first-party plugins.
 */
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

/**
 * Time budgets of plugin code called from a request. An action gets 40 s, inside the 60 s an MCP
 * client waits for a call by default, so it fails here before a client gives up and retries it.
 */
const ACTION_TIMEOUT_MS = 40_000;
const ACTION_TIMEOUT_MESSAGE =
  "It took longer than 40 seconds and was stopped. It may have partly run: check what it changed before running it again.";
const STATUS_TIMEOUT_MS = 10_000;
const INSTRUCTIONS_TIMEOUT_MS = 5000;
/** Each plugin's contribution to the copilot's instructions is cut to this length. */
const MAX_INSTRUCTION_CHARS = 4000;

const requirePlugin = (registry: PluginRegistry, pluginId: string) => {
  const plugin = registry.plugins.get(pluginId);
  if (!plugin) {
    throw notFound(`No plugin "${pluginId}".`);
  }
  return plugin;
};

/** What request-time plugin code runs as: the caller is the initiator. */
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

/** The plugin as the API shows it; one that is off gets no readiness check. */
const infoOf = async (call: RequestCall) =>
  toPluginInfo({
    installation: call.installation,
    organizationId: call.workspace.organizationId,
    plugin: call.plugin,
    readiness: isEnabled(call.plugin.manifest, call.installation) ? await readinessOf(call) : null,
    registry: registryOf(call.options),
  });

// ─── browsing ───────────────────────────────────────────────────────────────

/** Every plugin with the workspace's state (secrets only as set/unset flags). */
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

/** An object as action listing sees it: its attributes' types and what its records allow. */
interface OfferedOn {
  attributes: readonly { type: string }[];
  object: CrmObject;
}

/**
 * Whether the caller may run an action: a person signed in runs any; every other principal (the
 * copilot, an API key) only those the plugin offers to agents (`agent`).
 */
const offeredTo = (workspace: WorkspaceContext, action: RegisteredAction) =>
  workspace.actor.type === "user" || action.agent;

/**
 * Which of a plugin's actions apply where for the caller (`offeredTo`): on an object (of an
 * attribute type it has, and with every capability the action requires), or workspace-wide
 * (`null`).
 */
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
 * Actions of enabled, ready plugins for several targets at once, in the order given (a plugin
 * whose readiness check failed keeps its actions: nothing is known to be missing): for an
 * object (with its attributes, as the caller loaded them), its object/records/attribute actions
 * (typed ones only when the object has an attribute of their type, and none whose required
 * capabilities it lacks); for `null`, workspace actions. Only the actions the caller may run
 * (`offeredTo`). Installations and each plugin's readiness (which may call the plugin's status
 * checks) are read once per call, however many targets.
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

/** Actions of enabled, ready plugins for one object, or workspace-wide without one. */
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

// ─── running ────────────────────────────────────────────────────────────────

/**
 * The plugin's call in the workspace, once it is enabled and ready there: PRECONDITION_FAILED
 * otherwise, or SERVICE_UNAVAILABLE when its readiness check failed.
 */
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

/** How an action runs: its registry, and the runtime the jobs it starts get (the deployment's). */
export interface ActionRunOptions extends RegistryOptions {
  agents?: AgentRuntime | null;
}

/**
 * Runs a plugin action on its target and answers with its result, or the job it started; failures
 * come back as safe messages.
 */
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

// ─── configuring ────────────────────────────────────────────────────────────

/**
 * Turns a plugin on or off for the workspace, storing the choice (from then on it no longer
 * follows its tier's default). A core plugin is always on and refuses.
 */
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

/** Updates settings (validated against the manifest; `null` resets one, omitted ones are kept). */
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

/**
 * Sets write-only secrets (a value sets one, `null` or blank clears it, omitted ones are kept),
 * sealed per workspace and plugin.
 */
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

// ─── copilot ────────────────────────────────────────────────────────────────

/**
 * What enabled plugins add to the built-in copilot's instructions, one section per plugin
 * (each cut to 4,000 characters), or "" when none contribute. A failing contribution is skipped.
 */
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
