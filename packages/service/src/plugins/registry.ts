/**
 * The server-side plugin registry: every first-party plugin's server entry, imported statically
 * (plugins are compiled into the app and enabled per workspace — nothing is installed at runtime).
 *
 * `getPluginRegistry()` runs each plugin's `setup(api)` once and keeps what it registered. Field
 * types go straight into the field-type registry through `registerFieldType`, the function core
 * types use. Actions and jobs are stored with their generics erased behind closures that parse
 * JSON input with the plugin's own schemas, so the runtime can dispatch them from plain JSON.
 * Duplicate plugin, action, job or field-type ids throw at load. Loading a
 * plugin again (a re-evaluated module in development) replaces the field types it registered.
 */
import aiEnrich from "@repo/plugin-ai-enrich/server";
import copilotInstructions from "@repo/plugin-copilot-instructions/server";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";
import type {
  ActionOutcome,
  JobStepResult,
  ObjectCapability,
  PluginContext,
  PluginEventMap,
  PluginEventName,
  PluginReadiness,
  PluginServerApi,
  PluginServerDefinition,
  ResolvedTarget,
  RunHandle,
} from "@repo/plugin-sdk/server";
import webSearch from "@repo/plugin-web-search/server";
import type { ActionTargetKind } from "@repo/contract/plugin/plugin-schema";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { jsonValueSchema } from "@repo/contract/crm/value-schema";
import { ORPCError } from "@orpc/server";
import type { z } from "zod";

import { parseOrBadRequest } from "../crm/errors";
import {
  getRegisteredFieldType,
  registerFieldType,
  unregisterPluginFieldTypes,
} from "../crm/field-types";

/** Every first-party plugin's server entry, in display order. */
export const PLUGIN_SERVERS = [webSearch, aiEnrich, copilotInstructions] as const;

export interface RegisteredAction {
  /** Offered to the copilot and MCP. */
  agent: boolean;
  attributeTypes: string[];
  description: string;
  destructive: boolean;
  icon: string;
  id: string;
  /** The action's input schema, for forms and JSON Schema. */
  input: z.ZodObject;
  pluginId: string;
  /**
   * Parses `input` with the action's schema (BAD_REQUEST with every issue when invalid), once;
   * returns the action bound to the parsed input, to execute on a target.
   */
  prepare: (
    input: JsonObject,
  ) => (args: { ctx: PluginContext; target: ResolvedTarget }) => Promise<ActionOutcome>;
  /** Capabilities its target object must have; empty for none (see `ActionDefinition`). */
  requires: readonly ObjectCapability[];
  target: ActionTargetKind;
  title: string;
}

export interface RegisteredJob {
  id: string;
  input: z.ZodObject;
  /**
   * The job's `onAbandon`, or null: parses input and state with the job's schemas (a stored state
   * that no longer parses is passed as null), then lets the job release what the run holds.
   */
  onAbandon:
    | ((args: {
        ctx: PluginContext;
        error: string | null;
        input: JsonObject;
        lastStepFailed: boolean;
        outcome: "failed" | "cancelled";
        state: JsonValue | null;
      }) => Promise<void>)
    | null;
  pluginId: string;
  /** Parses input and state with the job's schemas, runs one step, re-validates the new state. */
  step: (args: {
    ctx: PluginContext;
    input: JsonObject;
    run: RunHandle;
    state: JsonValue | null;
  }) => Promise<JobStepResult<JsonValue>>;
}

export interface LoadedPlugin {
  actions: ReadonlyMap<string, RegisteredAction>;
  /** Full ids (`<pluginId>/<type>`) of the field types it registered. */
  fieldTypes: string[];
  instructions: ((args: { ctx: PluginContext }) => Promise<string | null>)[];
  jobs: ReadonlyMap<string, RegisteredJob>;
  manifest: PluginManifest;
  statusChecks: ((args: { ctx: PluginContext }) => Promise<PluginReadiness>)[];
}

/** Event handlers by event name, each tagged with its plugin (dispatch checks enablement). */
export type PluginEventHandlers = {
  [TName in PluginEventName]: {
    handler: (args: { ctx: PluginContext; event: PluginEventMap[TName] }) => Promise<void>;
    pluginId: string;
  }[];
};

export interface PluginRegistry {
  eventHandlers: PluginEventHandlers;
  plugins: ReadonlyMap<string, LoadedPlugin>;
}

const putUnique = <T>(map: Map<string, T>, id: string, value: T, what: string) => {
  if (map.has(id)) {
    throw new Error(`Duplicate ${what} "${id}".`);
  }
  map.set(id, value);
};

const invalidActionInput = (title: string, error: z.ZodError) => {
  const [first] = error.issues;
  const where = first && first.path.length > 0 ? `${first.path.map(String).join(".")}: ` : "";
  return new ORPCError("BAD_REQUEST", {
    data: {
      issues: error.issues.map((issue) => ({
        message: issue.message,
        path: issue.path.map(String),
      })),
    },
    message: `Invalid input for "${title}": ${where}${first?.message ?? "unexpected value"}`,
  });
};

const loadPlugin = (definition: PluginServerDefinition, eventHandlers: PluginEventHandlers) => {
  const { manifest } = definition;
  const pluginId = manifest.id;
  // Types a previous load of this plugin registered (a re-evaluated module in development).
  unregisterPluginFieldTypes(pluginId);
  const actions = new Map<string, RegisteredAction>();
  const jobs = new Map<string, RegisteredJob>();
  const loaded: LoadedPlugin = {
    actions,
    fieldTypes: [],
    instructions: [],
    jobs,
    manifest,
    statusChecks: [],
  };

  const api: PluginServerApi = {
    actions: {
      register: (action) => {
        putUnique(
          actions,
          action.id,
          {
            agent: action.agent ?? true,
            attributeTypes: action.attributeTypes ?? [],
            description: action.description,
            destructive: action.destructive ?? false,
            icon: action.icon,
            id: action.id,
            input: action.input,
            pluginId,
            prepare: (input) => {
              const parsed = action.input.safeParse(input);
              if (!parsed.success) {
                throw invalidActionInput(action.title, parsed.error);
              }
              return ({ ctx, target }) => action.execute({ ctx, input: parsed.data, target });
            },
            requires: action.requires ?? [],
            target: action.target,
            title: action.title,
          },
          `action ${pluginId}/${action.id}`,
        );
      },
    },
    events: {
      on: (event, handler) => {
        eventHandlers[event].push({ handler, pluginId });
      },
    },
    fieldTypes: {
      register: (fieldType) => {
        const pluginConfig: z.ZodType<JsonObject> = fieldType.config;
        const type = `${pluginId}/${fieldType.type}`;
        registerFieldType({
          cellAction: fieldType.cellAction ?? null,
          description: fieldType.description,
          filterVariant: fieldType.filterVariant,
          icon: fieldType.icon,
          label: fieldType.label,
          managedColumn: null,
          parseConfig: (config) => ({
            plugin: parseOrBadRequest(pluginConfig, config.plugin ?? {}, `${type} settings`),
          }),
          pluginConfig,
          pluginId,
          type,
          valueSchema: () => jsonValueSchema,
        });
        loaded.fieldTypes.push(type);
      },
    },
    instructions: {
      contribute: (contribute) => {
        loaded.instructions.push(contribute);
      },
    },
    jobs: {
      register: (job) => {
        const stateSchema: z.ZodType<JsonValue> = job.state;
        const { onAbandon } = job;
        putUnique(
          jobs,
          job.id,
          {
            id: job.id,
            input: job.input,
            onAbandon: onAbandon
              ? ({ ctx, error, input, lastStepFailed, outcome, state }) => {
                  const stored = state === null ? null : job.state.safeParse(state);
                  return onAbandon({
                    ctx,
                    error,
                    input: parseOrBadRequest(job.input, input, `input for job "${job.id}"`),
                    lastStepFailed,
                    outcome,
                    state: stored?.success ? stored.data : null,
                  });
                }
              : null,
            pluginId,
            step: async ({ ctx, input, run, state }) => {
              const result = await job.step({
                ctx,
                input: parseOrBadRequest(job.input, input, `input for job "${job.id}"`),
                run,
                state: state === null ? null : job.state.parse(state),
              });
              return { ...result, state: stateSchema.parse(result.state) };
            },
          },
          `job ${pluginId}/${job.id}`,
        );
      },
    },
    manifest,
    status: {
      check: (check) => {
        loaded.statusChecks.push(check);
      },
    },
  };

  definition.setup(api);
  return loaded;
};

/**
 * Runs each definition's setup and collects its registrations. Throws on duplicate plugin ids
 * (and, via the registrations, on duplicate action, job or field-type ids).
 */
export const createPluginRegistry = (
  definitions: readonly PluginServerDefinition[],
): PluginRegistry => {
  const eventHandlers: PluginEventHandlers = {
    "attribute.created": [],
    "record.created": [],
    "record.deleted": [],
    "record.updated": [],
  };
  const plugins = new Map<string, LoadedPlugin>();
  for (const definition of definitions) {
    if (plugins.has(definition.manifest.id)) {
      throw new Error(`Duplicate plugin "${definition.manifest.id}".`);
    }
    plugins.set(definition.manifest.id, loadPlugin(definition, eventHandlers));
  }
  return { eventHandlers, plugins };
};

let registry: PluginRegistry | null = null;

/** Every plugin's registrations, loaded (setup run) on first use. */
export const getPluginRegistry = () => {
  registry ??= createPluginRegistry(PLUGIN_SERVERS);
  return registry;
};

/** The registry a caller passed (tests run their own plugins), else the app's. */
export const registryOf = (options: { registry?: PluginRegistry }) =>
  options.registry ?? getPluginRegistry();

/** Every plugin's manifest, in display order. */
export const listPluginManifests = () =>
  [...getPluginRegistry().plugins.values()].map((plugin) => plugin.manifest);

export const getPlugin = (pluginId: string) => getPluginRegistry().plugins.get(pluginId) ?? null;

/** A field type by full id — core or plugin (plugins are loaded first). */
export const resolveFieldType = (type: string) => {
  getPluginRegistry();
  return getRegisteredFieldType(type);
};
