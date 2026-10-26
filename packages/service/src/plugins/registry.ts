/**
 * The server-side plugin registry: every first-party plugin's server entry, imported statically
 * (plugins are compiled into the app and enabled per workspace — nothing is installed at runtime).
 *
 * `getPluginRegistry()` runs each plugin's `setup(api)` once and keeps what it registered. Field
 * types go straight into the field-type registry through `registerFieldType`, the function core
 * types use. Actions, jobs and methods are stored with their generics erased behind closures
 * that parse JSON input with the plugin's own schemas, so the runtime can dispatch them from
 * plain JSON. Duplicate plugin, action, job, method or field-type ids throw at load. Loading a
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
import type { z } from "zod";

import { badRequest } from "../crm/errors";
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
  /** Parses `input` with the action's schema (BAD_REQUEST when invalid), then runs it. */
  execute: (args: {
    ctx: PluginContext;
    input: JsonObject;
    target: ResolvedTarget;
  }) => Promise<ActionOutcome>;
  icon: string;
  id: string;
  /** The action's input schema, for forms and JSON Schema. */
  input: z.ZodObject;
  pluginId: string;
  /** Changes nothing; agents may call it without asking. */
  readOnly: boolean;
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

export interface RegisteredMethod {
  /** Parses input, runs the handler, validates the output with the method's schema. */
  call: (args: { ctx: PluginContext; input: JsonValue }) => Promise<JsonValue>;
  id: string;
  pluginId: string;
}

export interface LoadedPlugin {
  actions: ReadonlyMap<string, RegisteredAction>;
  /** Full ids (`<pluginId>/<type>`) of the field types it registered. */
  fieldTypes: string[];
  instructions: ((args: { ctx: PluginContext }) => Promise<string | null>)[];
  jobs: ReadonlyMap<string, RegisteredJob>;
  manifest: PluginManifest;
  methods: ReadonlyMap<string, RegisteredMethod>;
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

const parseOrBadRequest = <TSchema extends z.ZodType>(
  schema: TSchema,
  value: JsonValue,
  what: string,
): z.output<TSchema> => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw badRequest(`Invalid ${what}: ${parsed.error.issues[0]?.message ?? "unexpected value"}`);
  }
  return parsed.data;
};

const loadPlugin = (definition: PluginServerDefinition, eventHandlers: PluginEventHandlers) => {
  const { manifest } = definition;
  const pluginId = manifest.id;
  // Types a previous load of this plugin registered (a re-evaluated module in development).
  unregisterPluginFieldTypes(pluginId);
  const actions = new Map<string, RegisteredAction>();
  const jobs = new Map<string, RegisteredJob>();
  const methods = new Map<string, RegisteredMethod>();
  const loaded: LoadedPlugin = {
    actions,
    fieldTypes: [],
    instructions: [],
    jobs,
    manifest,
    methods,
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
            execute: ({ ctx, input, target }) =>
              action.execute({
                ctx,
                input: parseOrBadRequest(action.input, input, `input for "${action.id}"`),
                target,
              }),
            icon: action.icon,
            id: action.id,
            input: action.input,
            pluginId,
            readOnly: action.readOnly ?? false,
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
    methods: {
      register: (method) => {
        const outputSchema: z.ZodType<JsonValue> = method.output;
        putUnique(
          methods,
          method.id,
          {
            call: async ({ ctx, input }) =>
              outputSchema.parse(
                await method.handler({
                  ctx,
                  input: parseOrBadRequest(method.input, input, `input for "${method.id}"`),
                }),
              ),
            id: method.id,
            pluginId,
          },
          `method ${pluginId}/${method.id}`,
        );
      },
    },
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
 * (and, via the registrations, on duplicate action, job, method or field-type ids).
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

/** Every plugin's manifest, in display order. */
export const listPluginManifests = () =>
  [...getPluginRegistry().plugins.values()].map((plugin) => plugin.manifest);

export const getPlugin = (pluginId: string) => getPluginRegistry().plugins.get(pluginId) ?? null;

/** A field type by full id — core or plugin (plugins are loaded first). */
export const resolveFieldType = (type: string) => {
  getPluginRegistry();
  return getRegisteredFieldType(type);
};
