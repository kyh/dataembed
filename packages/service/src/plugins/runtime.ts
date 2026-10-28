/**
 * The plugin runtime: what the plugins API, the copilot and MCP call to browse, configure and
 * run plugins in a workspace.
 *
 * - Browsing (`listPlugins`, `getPluginInfo`, `listPluginActions`) needs any principal.
 * - Running (`runPluginAction`) needs `plugins:run`; the plugin must be enabled and ready, the
 *   input valid for the action's schema, the action offered to the caller (agents only run the
 *   actions their plugin offers to agents), and plugin code then acts with the caller's scopes
 *   (see `context.ts`).
 * - Configuring (`setPluginEnabled`, `updatePluginSettings`, `setPluginSecrets`) is for owners and
 *   admins (the procedures' access).
 *
 * Every function takes an optional registry (tests run their own plugins); the default is the
 * app's first-party plugins.
 */
import type { CrmObject } from "@repo/contract/object/object-schema";
import type {
  ActionResult,
  PluginActionInfo,
  PluginInfo,
  RunActionInput,
  SetPluginSecretsInput,
  UpdatePluginSettingsInput,
} from "@repo/contract/plugin/plugin-schema";
import { db } from "@repo/db/drizzle-client";
import { ORPCError } from "@orpc/server";
import type { z } from "zod";

import { toCrmObject } from "../crm/dto";
import { forbidden, notFound } from "../crm/errors";
import { loadObjectSchema } from "../crm/metadata";
import type { EngineOptions } from "../runs/engine";
import { createRuntimeContext } from "../runs/engine";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { assertScope } from "../workspace/workspace-context";
import { missingCapability, resolveActionTarget } from "./action-target";
import { withDeadline } from "./deadline";
import type { InstallationState } from "./installation-store";
import {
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
import type { LoadedPlugin, PluginRegistry, RegisteredAction } from "./registry";
import { getPluginRegistry } from "./registry";

/**
 * Time budgets of plugin code called from a request. A quick action gets 40 s, inside the 60 s an
 * MCP client waits for a call by default, so it fails here before a client gives up and retries
 * it; longer work belongs in a run.
 */
const ACTION_TIMEOUT_MS = 40_000;
const ACTION_TIMEOUT_MESSAGE =
  "It took longer than 40 seconds and was stopped. It may have partly run: check what it changed before running it again.";
const STATUS_TIMEOUT_MS = 10_000;
const INSTRUCTIONS_TIMEOUT_MS = 5000;
/** Each plugin's contribution to the copilot's instructions is cut to this length. */
const MAX_INSTRUCTION_CHARS = 4000;

export type RuntimeOptions = EngineOptions;

const registryOf = (options: RuntimeOptions): PluginRegistry =>
  options.registry ?? getPluginRegistry();

const requirePlugin = (registry: PluginRegistry, pluginId: string) => {
  const plugin = registry.plugins.get(pluginId);
  if (!plugin) {
    throw notFound(`No plugin "${pluginId}".`);
  }
  return plugin;
};

/** A context for request-time plugin code: the caller is the initiator, no run. */
const requestContext = (
  workspace: WorkspaceContext,
  plugin: LoadedPlugin,
  origin: string,
  timeoutMs: number,
  options: RuntimeOptions,
) =>
  createRuntimeContext(
    { initiator: workspace, origin, plugin, run: null, signal: AbortSignal.timeout(timeoutMs) },
    options,
  );

const readinessOf = async (
  workspace: WorkspaceContext,
  plugin: LoadedPlugin,
  options: RuntimeOptions,
) =>
  pluginReadiness(
    plugin,
    await requestContext(workspace, plugin, "status", STATUS_TIMEOUT_MS, options),
  );

const infoOf = async (
  workspace: WorkspaceContext,
  plugin: LoadedPlugin,
  installation: InstallationState,
  options: RuntimeOptions,
) =>
  toPluginInfo(
    plugin,
    workspace.organizationId,
    installation,
    await readinessOf(workspace, plugin, options),
  );

// ─── browsing ───────────────────────────────────────────────────────────────

/** Every plugin with the workspace's state (secrets only as set/unset flags). */
export const listPlugins = async (
  workspace: WorkspaceContext,
  options: RuntimeOptions = {},
): Promise<PluginInfo[]> => {
  const plugins = [...registryOf(options).plugins.values()];
  const installations = await loadInstallations(
    workspace.organizationId,
    plugins.map((plugin) => plugin.manifest),
  );
  return Promise.all(
    plugins.flatMap((plugin) => {
      const installation = installations.get(plugin.manifest.id);
      return installation ? [infoOf(workspace, plugin, installation, options)] : [];
    }),
  );
};

export const getPluginInfo = async (
  workspace: WorkspaceContext,
  pluginId: string,
  options: RuntimeOptions = {},
): Promise<PluginInfo> => {
  const plugin = requirePlugin(registryOf(options), pluginId);
  const installation = await loadInstallation(workspace.organizationId, plugin.manifest);
  return infoOf(workspace, plugin, installation, options);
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
 * Actions of enabled, ready plugins for several targets at once, in the order given: for an
 * object ref, its object/records/attribute actions (typed ones only when the object has an
 * attribute of their type, and none whose required capabilities it lacks); for `null`, workspace
 * actions. Only the actions the caller may run (`offeredTo`). Installations and each plugin's
 * readiness (which may call the plugin's status checks) are read once per call, however many
 * targets.
 */
export const listPluginActionsByTarget = async (
  workspace: WorkspaceContext,
  input: { targets: readonly (string | null)[] },
  options: RuntimeOptions = {},
): Promise<PluginActionInfo[][]> => {
  const plugins = [...registryOf(options).plugins.values()];
  const installations = await loadInstallations(
    workspace.organizationId,
    plugins.map((plugin) => plugin.manifest),
  );
  const readiness = new Map<string, Promise<PluginReadinessState>>();
  const readinessOnce = (plugin: LoadedPlugin) => {
    const known = readiness.get(plugin.manifest.id);
    if (known) {
      return known;
    }
    const checked = readinessOf(workspace, plugin, options);
    readiness.set(plugin.manifest.id, checked);
    return checked;
  };
  return await Promise.all(
    input.targets.map(async (target) => {
      const schema = target ? await loadObjectSchema(db, workspace.organizationId, target) : null;
      const on = schema && {
        attributes: schema.attributes,
        object: toCrmObject(schema.object, schema.dataSource),
      };
      const perPlugin = await Promise.all(
        plugins.map(async (plugin) => {
          const actions = offeredActions(workspace, plugin, on);
          if (actions.length === 0 || !installations.get(plugin.manifest.id)?.enabled) {
            return [];
          }
          const state = await readinessOnce(plugin);
          return state.status === "ready" ? actions.map(toActionInfo) : [];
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
  options: RuntimeOptions = {},
): Promise<PluginActionInfo[]> => {
  const [actions = []] = await listPluginActionsByTarget(
    workspace,
    { targets: [input.object || null] },
    options,
  );
  return actions;
};

// ─── running ────────────────────────────────────────────────────────────────

/** PRECONDITION_FAILED unless the plugin is enabled and ready in the workspace. */
const requireUsable = async (
  workspace: WorkspaceContext,
  plugin: LoadedPlugin,
  options: RuntimeOptions,
  { needsReady }: { needsReady: boolean },
) => {
  const { name } = plugin.manifest;
  const installation = await loadInstallation(workspace.organizationId, plugin.manifest);
  if (!installation.enabled) {
    throw new ORPCError("PRECONDITION_FAILED", {
      message: `${name} is turned off for this workspace. Turn it on in Settings → Plugins.`,
    });
  }
  if (needsReady) {
    const readiness = await readinessOf(workspace, plugin, options);
    if (readiness.status !== "ready") {
      throw new ORPCError("PRECONDITION_FAILED", {
        message: readiness.statusMessage ?? `${name} needs configuration.`,
      });
    }
  }
};

const issuesOf = (error: z.ZodError) =>
  error.issues.map((issue) => ({
    message: issue.message,
    path: issue.path.map(String),
  }));

const invalidInput = (action: RegisteredAction, error: z.ZodError) => {
  const [first] = error.issues;
  const where = first && first.path.length > 0 ? `${first.path.map(String).join(".")}: ` : "";
  return new ORPCError("BAD_REQUEST", {
    data: { issues: issuesOf(error) },
    message: `Invalid input for "${action.title}": ${where}${first?.message ?? "unexpected value"}`,
  });
};

/**
 * Runs a plugin action on its target. Quick actions answer with a result; long ones start a run
 * and answer with it. Plugin failures come back as safe messages.
 */
export const runPluginAction = async (
  workspace: WorkspaceContext,
  input: RunActionInput,
  options: RuntimeOptions = {},
): Promise<ActionResult> => {
  assertScope(workspace, "plugins:run");
  const plugin = requirePlugin(registryOf(options), input.pluginId);
  const action = plugin.actions.get(input.actionId);
  if (!action) {
    throw notFound(`${plugin.manifest.name} has no action "${input.actionId}".`);
  }
  if (!offeredTo(workspace, action)) {
    throw forbidden(`"${action.title}" can only be run from the app, not by an agent.`);
  }
  await requireUsable(workspace, plugin, options, { needsReady: true });
  const parsed = action.input.safeParse(input.input);
  if (!parsed.success) {
    throw invalidInput(action, parsed.error);
  }
  const target = await resolveActionTarget(workspace, action, input.target);
  const ctx = await requestContext(workspace, plugin, action.id, ACTION_TIMEOUT_MS, options);
  try {
    const outcome = await withDeadline(
      action.execute({ ctx, input: input.input, target }),
      ctx.signal,
      { message: ACTION_TIMEOUT_MESSAGE },
    );
    return outcome.kind === "run"
      ? { kind: "run", run: outcome.run }
      : { data: outcome.data ?? null, kind: "result", message: outcome.message ?? null };
  } catch (error) {
    throw toPluginClientError(error, plugin.manifest.name);
  }
};

// ─── configuring ────────────────────────────────────────────────────────────

/** Turns a plugin on or off for the workspace. */
export const setPluginEnabled = async (
  workspace: WorkspaceContext,
  input: { enabled: boolean; pluginId: string },
  options: RuntimeOptions = {},
): Promise<PluginInfo> => {
  const plugin = requirePlugin(registryOf(options), input.pluginId);
  await db.transaction(async (tx) => {
    const state = await lockInstallation(tx, workspace.organizationId, plugin.manifest);
    await saveInstallation(tx, workspace.organizationId, plugin.manifest.id, {
      ...state,
      enabled: input.enabled,
    });
  });
  return getPluginInfo(workspace, input.pluginId, options);
};

/** Updates settings (validated against the manifest; `null` resets one, omitted ones are kept). */
export const updatePluginSettings = async (
  workspace: WorkspaceContext,
  input: UpdatePluginSettingsInput,
  options: RuntimeOptions = {},
): Promise<PluginInfo> => {
  const { organizationId } = workspace;
  const plugin = requirePlugin(registryOf(options), input.pluginId);
  const { manifest } = plugin;
  await db.transaction(async (tx) => {
    const state = await lockInstallation(tx, organizationId, manifest);
    const settings = applySettingsUpdate(manifest, state.settings, input.settings);
    await saveInstallation(tx, organizationId, manifest.id, { ...state, settings });
  });
  return getPluginInfo(workspace, input.pluginId, options);
};

/**
 * Sets write-only secrets (a value sets one, `null` or blank clears it, omitted ones are kept),
 * sealed per workspace and plugin.
 */
export const setPluginSecrets = async (
  workspace: WorkspaceContext,
  input: SetPluginSecretsInput,
  options: RuntimeOptions = {},
): Promise<PluginInfo> => {
  const { organizationId } = workspace;
  const plugin = requirePlugin(registryOf(options), input.pluginId);
  const { manifest } = plugin;
  await db.transaction(async (tx) => {
    const state = await lockInstallation(tx, organizationId, manifest);
    const secrets = sealPluginSecrets(
      applySecretsUpdate(
        manifest,
        openPluginSecrets(state.secrets, organizationId, manifest.id),
        input.secrets,
      ),
      organizationId,
      manifest.id,
    );
    await saveInstallation(tx, organizationId, manifest.id, { ...state, secrets });
  });
  return getPluginInfo(workspace, input.pluginId, options);
};

// ─── copilot ────────────────────────────────────────────────────────────────

const cut = (text: string) =>
  text.length > MAX_INSTRUCTION_CHARS ? `${text.slice(0, MAX_INSTRUCTION_CHARS - 1)}…` : text;

/**
 * What enabled plugins add to the built-in copilot's instructions, one section per plugin
 * (each cut to 4,000 characters), or "" when none contribute. A failing contribution is skipped.
 */
export const collectPluginInstructions = async (
  workspace: WorkspaceContext,
  options: RuntimeOptions = {},
): Promise<string> => {
  const plugins = [...registryOf(options).plugins.values()].filter(
    (plugin) => plugin.instructions.length > 0,
  );
  const installations = await loadInstallations(
    workspace.organizationId,
    plugins.map((plugin) => plugin.manifest),
  );
  const sections = await Promise.all(
    plugins.map(async (plugin) => {
      if (!installations.get(plugin.manifest.id)?.enabled) {
        return null;
      }
      try {
        const ctx = await requestContext(
          workspace,
          plugin,
          "instructions",
          INSTRUCTIONS_TIMEOUT_MS,
          options,
        );
        const parts = await withDeadline(
          Promise.all(plugin.instructions.map((contribute) => contribute({ ctx }))),
          ctx.signal,
        );
        const text = parts.filter(Boolean).join("\n\n").trim();
        return text ? `## ${plugin.manifest.name}\n\n${cut(text)}` : null;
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
