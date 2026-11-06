/**
 * The server-side plugin registry: every bundled plugin's manifest and server entry
 * (`@repo/bundled-plugins`), compiled in and enabled per workspace — nothing is installed at
 * runtime and nothing is global but the app's one registry, built on first use.
 *
 * `createPluginRegistry` is pure: it runs each server entry's `setup` once against a collecting
 * API and validates, strictly [herdr], what the compiler can't see — refusing a plugin with a
 * `PluginLoadError` naming its code. It resolves every contribution once: field types (the core
 * ones included) with their server bindings, view types and panels with their options' JSON
 * Schemas, templates with their bodies. Actions and jobs are stored with their generics erased
 * behind closures that parse JSON input with the plugin's own schemas, so the runtime dispatches
 * them from plain JSON. The result is frozen shallowly (never a zod schema).
 */
import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { BUNDLED_SERVERS } from "@repo/bundled-plugins/server";
import type { AttributeRefField } from "@repo/contract/crm/attribute-ref";
import {
  ATTRIBUTE_REF_KEY,
  attributeRefFields,
  attributeRefFieldsOfJsonSchema,
} from "@repo/contract/crm/attribute-ref";
import type { JsonObject, JsonValue } from "@repo/contract/crm/value-schema";
import { isJsonObject, jsonObjectSchema, jsonValueSchema } from "@repo/contract/crm/value-schema";
import type { ActionTargetKind, ObjectCapability } from "@repo/contract/plugin/plugin-schema";
import type { ContributionKind, PluginTier } from "@repo/contract/plugin/type-id";
import { contributionId } from "@repo/contract/plugin/type-id";
import type { FieldTypeServerBinding } from "@repo/plugin-sdk/contributions/field-types";
import type { PanelContribution } from "@repo/plugin-sdk/contributions/panels";
import type { TemplateServerBinding } from "@repo/plugin-sdk/contributions/templates";
import type { PluginLoadErrorCode } from "@repo/plugin-sdk/errors";
import { PluginLoadError } from "@repo/plugin-sdk/errors";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";
import type {
  ActionOutcome,
  JobStepResult,
  PluginContext,
  PluginEventMap,
  PluginEventName,
  PluginReadiness,
  PluginServerApi,
  PluginServerDefinition,
  ResolvedTarget,
  RunHandle,
} from "@repo/plugin-sdk/server";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { firstIssueText, parseOrBadRequest } from "../crm/errors";
import type { RegisteredFieldType } from "../crm/field-types";
import { CORE_FIELDS_PLUGIN_ID, coreFieldTypes, toRegisteredFieldType } from "../crm/field-types";
import type { RegisteredTemplate } from "../crm/templates";
import type { RegisteredViewType } from "../crm/view-types";
import { toRegisteredViewType } from "../crm/view-types";
import { settingsJsonSchema } from "./plugin-settings";

/** What every registered contribution carries: its ids, its plugin, and where it sorts. */
export interface RegisteredContributionBase {
  /** Full id (contributionId). */
  id: string;
  localId: string;
  pluginId: string;
  pluginName: string;
  /** Its plugin's place in the bundled order. */
  rank: number;
  tier: PluginTier;
}

export interface RegisteredPanel extends RegisteredContributionBase {
  attributeRefs: ReadonlyMap<string, AttributeRefField>;
  declaration: PanelContribution;
  /** JSON Schema (input side) of its options; null when it takes none. */
  optionsSchema: JsonObject | null;
}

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
  instructions: readonly ((args: { ctx: PluginContext }) => Promise<string | null>)[];
  jobs: ReadonlyMap<string, RegisteredJob>;
  manifest: PluginManifest;
  /** Its place in the bundled order. */
  rank: number;
  statusChecks: readonly ((args: { ctx: PluginContext }) => Promise<PluginReadiness>)[];
}

/** Event handlers by event name, each tagged with its plugin (dispatch checks enablement). */
type PluginEventHandlers = {
  [TName in PluginEventName]: readonly {
    handler: (args: { ctx: PluginContext; event: PluginEventMap[TName] }) => Promise<void>;
    pluginId: string;
  }[];
};

/** The handlers setups register, while the registry is built. */
type CollectedHandlers = {
  [TName in PluginEventName]: PluginEventHandlers[TName][number][];
};

export interface PluginRegistry {
  eventHandlers: Readonly<PluginEventHandlers>;
  /** Every field type by full id, core (core-fields) and plugin alike. */
  fieldTypes: ReadonlyMap<string, RegisteredFieldType>;
  panels: ReadonlyMap<string, RegisteredPanel>;
  /** In bundled order. */
  plugins: ReadonlyMap<string, LoadedPlugin>;
  /** In bundled order. */
  templates: readonly RegisteredTemplate[];
  viewTypes: ReadonlyMap<string, RegisteredViewType>;
}

const invalidActionInput = (title: string, error: z.ZodError) =>
  new ORPCError("BAD_REQUEST", {
    data: {
      issues: error.issues.map((issue) => ({
        message: issue.message,
        path: issue.path.map(String),
      })),
    },
    message: `Invalid input for "${title}": ${firstIssueText(error)}`,
  });

const loadError = (code: PluginLoadErrorCode, pluginId: string, detail: string) =>
  new PluginLoadError(code, pluginId, detail);

// ─── options and settings schemas ───────────────────────────────────────────

/** How many places of a JSON Schema carry an attribute reference's mark. */
const refMarks = (value: JsonValue): number => {
  if (Array.isArray(value)) {
    return value.reduce<number>((count, item) => count + refMarks(item), 0);
  }
  if (!isJsonObject(value)) {
    return 0;
  }
  return Object.entries(value).reduce<number>(
    (count, [key, item]) => count + (key === ATTRIBUTE_REF_KEY ? 1 : refMarks(item)),
    0,
  );
};

const propertiesSchema = z.object({ properties: z.record(z.string(), jsonValueSchema) });

/**
 * What's wrong with how an options schema uses attributeRef, or null: a reference is a top-level
 * field or a top-level list's items (nothing deeper), and a single reference has no default.
 */
const attributeRefProblem = (json: JsonObject): string | null => {
  const fields = attributeRefFieldsOfJsonSchema(json);
  if (refMarks(json) !== fields.size) {
    return "an attributeRef is nested; references go at the top level only";
  }
  const properties = propertiesSchema.safeParse(json);
  for (const [key, field] of fields) {
    const property = properties.success ? properties.data.properties[key] : undefined;
    if (!field.many && property !== undefined && isJsonObject(property) && "default" in property) {
      return `the single reference "${key}" has a default`;
    }
  }
  return null;
};

/** An options schema as JSON Schema (input side), refused when it can't be one or misuses refs. */
const optionsJsonSchema = (pluginId: string, what: string, options: z.ZodObject): JsonObject => {
  let json: JsonObject;
  try {
    json = jsonObjectSchema.parse(z.toJSONSchema(options, { io: "input" }));
  } catch (error) {
    throw loadError(
      "bad_options_schema",
      pluginId,
      `${what} options have no JSON Schema (${String(error)})`,
    );
  }
  const problem = attributeRefProblem(json);
  if (problem) {
    throw loadError("bad_options_schema", pluginId, `${what} options: ${problem}`);
  }
  return json;
};

/** Settings must parse {} (every key defaulted or optional) to JSON, and be a JSON Schema. */
const checkSettings = (manifest: PluginManifest) => {
  const fail = (detail: string) => loadError("bad_settings_schema", manifest.id, detail);
  const defaults = manifest.settings.safeParse({});
  if (!defaults.success || !jsonObjectSchema.safeParse(defaults.data).success) {
    throw fail("its settings don't parse {} to JSON: give every key a default or make it optional");
  }
  try {
    settingsJsonSchema(manifest.settings);
  } catch (error) {
    throw fail(`its settings have no JSON Schema (${String(error)})`);
  }
};

// ─── loading one plugin ─────────────────────────────────────────────────────

/** What a plugin's setup bound and registered. */
interface Collected {
  fieldTypes: Map<string, FieldTypeServerBinding>;
  plugin: LoadedPlugin;
  templates: Map<string, TemplateServerBinding>;
}

const putUnique = <T>(
  map: Map<string, T>,
  pluginId: string,
  id: string,
  value: T,
  what: string,
) => {
  if (map.has(id)) {
    throw loadError("duplicate_id", pluginId, `${what} "${id}" is registered twice`);
  }
  map.set(id, value);
};

/** Runs a plugin's setup against an API that collects what it registers and binds. */
const loadPlugin = (
  definition: PluginServerDefinition | null,
  manifest: PluginManifest,
  rank: number,
  eventHandlers: CollectedHandlers,
): Collected => {
  const pluginId = manifest.id;
  const actions = new Map<string, RegisteredAction>();
  const jobs = new Map<string, RegisteredJob>();
  const instructions: LoadedPlugin["instructions"][number][] = [];
  const statusChecks: LoadedPlugin["statusChecks"][number][] = [];
  const fieldTypes = new Map<string, FieldTypeServerBinding>();
  const templates = new Map<string, TemplateServerBinding>();

  const bindDeclared =
    <B>(
      kind: ContributionKind,
      declared: readonly { id: string }[] | undefined,
      bound: Map<string, B>,
    ) =>
    (id: string, binding: B) => {
      if (!(declared ?? []).some((declaration) => declaration.id === id)) {
        throw loadError(
          "undeclared_binding",
          pluginId,
          `${kind} "${id}" is bound but not declared`,
        );
      }
      putUnique(bound, pluginId, id, binding, `${kind} binding`);
    };

  const api: PluginServerApi = {
    actions: {
      register: (action) => {
        putUnique(
          actions,
          pluginId,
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
          "action",
        );
      },
    },
    events: {
      on: (event, handler) => {
        eventHandlers[event].push({ handler, pluginId });
      },
    },
    fieldTypes: { bind: bindDeclared("fieldTypes", manifest.contributes.fieldTypes, fieldTypes) },
    instructions: {
      contribute: (contribute) => {
        instructions.push(contribute);
      },
    },
    jobs: {
      register: (job) => {
        const stateSchema: z.ZodType<JsonValue> = job.state;
        const { onAbandon } = job;
        putUnique(
          jobs,
          pluginId,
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
          "job",
        );
      },
    },
    manifest,
    status: {
      check: (check) => {
        statusChecks.push(check);
      },
    },
    templates: { bind: bindDeclared("templates", manifest.contributes.templates, templates) },
  };

  definition?.setup(api);
  return {
    fieldTypes,
    plugin: {
      actions,
      instructions: Object.freeze(instructions),
      jobs,
      manifest,
      rank,
      statusChecks: Object.freeze(statusChecks),
    },
    templates,
  };
};

// ─── the registry ───────────────────────────────────────────────────────────

const baseOf = (
  plugin: LoadedPlugin,
  kind: ContributionKind,
  localId: string,
): RegisteredContributionBase => ({
  id: contributionId(plugin.manifest, kind, localId),
  localId,
  pluginId: plugin.manifest.id,
  pluginName: plugin.manifest.name,
  rank: plugin.rank,
  tier: plugin.manifest.tier,
});

/** 1–3: every plugin listed once, with its own server entry (or null) and usable settings. */
const checkListed = (
  manifests: readonly PluginManifest[],
  servers: ReadonlyMap<string, PluginServerDefinition | null>,
) => {
  const pluginIds = new Set<string>();
  for (const manifest of manifests) {
    if (pluginIds.has(manifest.id)) {
      throw loadError("duplicate_id", manifest.id, "the plugin is listed twice");
    }
    pluginIds.add(manifest.id);
    const server = servers.get(manifest.id);
    if (server === undefined) {
      throw loadError("invalid_manifest", manifest.id, "it has no server entry (null for none)");
    }
    if (server !== null && server.manifest !== manifest) {
      throw loadError(
        "invalid_manifest",
        manifest.id,
        "its server entry was defined with another manifest than the one listed",
      );
    }
    checkSettings(manifest);
  }
};

/** The registry as it is built: each plugin's contributions resolved into it in bundled order. */
class RegistryBuilder {
  readonly eventHandlers: CollectedHandlers = {
    "attribute.created": [],
    "record.created": [],
    "record.deleted": [],
    "record.updated": [],
  };
  readonly fieldTypes = new Map<string, RegisteredFieldType>();
  readonly panels = new Map<string, RegisteredPanel>();
  readonly plugins = new Map<string, LoadedPlugin>();
  readonly templates: RegisteredTemplate[] = [];
  readonly viewTypes = new Map<string, RegisteredViewType>();
  private readonly fullIds = new Map<ContributionKind, Set<string>>();

  /** 4: a full id is one plugin's, per kind. */
  claim(kind: ContributionKind, pluginId: string, id: string) {
    const claimed = this.fullIds.get(kind) ?? new Set<string>();
    if (claimed.has(id)) {
      throw loadError("duplicate_id", pluginId, `${kind} "${id}" is declared by another plugin`);
    }
    claimed.add(id);
    this.fullIds.set(kind, claimed);
  }

  /** 5–7 for field types: column storage is core's; each is bound; its cell action exists. */
  addFieldTypes({ fieldTypes, plugin }: Collected) {
    const { manifest } = plugin;
    if (manifest.id === CORE_FIELDS_PLUGIN_ID) {
      for (const fieldType of coreFieldTypes(manifest)) {
        this.claim("fieldTypes", manifest.id, fieldType.type);
        this.fieldTypes.set(fieldType.type, fieldType);
      }
    }
    for (const declaration of manifest.contributes.fieldTypes ?? []) {
      const { id } = baseOf(plugin, "fieldTypes", declaration.id);
      this.claim("fieldTypes", manifest.id, id);
      const fail = (code: PluginLoadErrorCode, detail: string) =>
        loadError(code, manifest.id, `field type "${declaration.id}" ${detail}`);
      if (manifest.tier !== "core" && declaration.storage !== "overlay") {
        throw fail("core_only", "declares column storage");
      }
      const binding = fieldTypes.get(declaration.id);
      if (!binding) {
        throw fail("unbound_contribution", "is never bound");
      }
      if (declaration.cellAction !== undefined && !plugin.actions.has(declaration.cellAction)) {
        throw fail(
          "unknown_action",
          `runs cells with "${declaration.cellAction}", not an action of its plugin`,
        );
      }
      if (declaration.config) {
        optionsJsonSchema(manifest.id, `field type "${declaration.id}" config`, declaration.config);
      }
      this.fieldTypes.set(id, toRegisteredFieldType(manifest, declaration, binding));
    }
  }

  /** 3–4 for view types and panels: their options' JSON Schemas (a panel's parse {}). */
  addViewTypesAndPanels({ plugin }: Collected) {
    const { manifest } = plugin;
    for (const declaration of manifest.contributes.viewTypes ?? []) {
      const { id } = baseOf(plugin, "viewTypes", declaration.id);
      this.claim("viewTypes", manifest.id, id);
      optionsJsonSchema(manifest.id, `view type "${declaration.id}"`, declaration.options);
      this.viewTypes.set(id, toRegisteredViewType(plugin, declaration));
    }
    for (const declaration of manifest.contributes.panels ?? []) {
      const base = baseOf(plugin, "panels", declaration.id);
      this.claim("panels", manifest.id, base.id);
      const { options } = declaration;
      const what = `panel "${declaration.id}"`;
      if (options && !options.safeParse({}).success) {
        throw loadError("bad_options_schema", manifest.id, `${what} options don't parse {}`);
      }
      this.panels.set(base.id, {
        ...base,
        attributeRefs: options ? attributeRefFields(options) : new Map(),
        declaration,
        optionsSchema: options ? optionsJsonSchema(manifest.id, what, options) : null,
      });
    }
  }

  /** 4 and 7 for templates (each bound) and data-source kinds (ids only: the contract has them). */
  addTemplatesAndKinds({ plugin, templates }: Collected) {
    const { manifest } = plugin;
    for (const declaration of manifest.contributes.templates ?? []) {
      const base = baseOf(plugin, "templates", declaration.id);
      this.claim("templates", manifest.id, base.id);
      const binding = templates.get(declaration.id);
      if (!binding) {
        throw loadError(
          "unbound_contribution",
          manifest.id,
          `template "${declaration.id}" is never bound`,
        );
      }
      this.templates.push({ ...base, declaration, objects: binding.objects });
    }
    for (const declaration of manifest.contributes.dataSourceKinds ?? []) {
      this.claim(
        "dataSourceKinds",
        manifest.id,
        contributionId(manifest, "dataSourceKinds", declaration.id),
      );
    }
  }

  /** 7: what a `when` or an attributeRef names is a registered field type. */
  checkFieldTypeNames() {
    const require = (pluginId: string, what: string, types: readonly string[]) => {
      const unknown = types.filter((type) => !this.fieldTypes.has(type));
      if (unknown.length > 0) {
        throw loadError(
          "unknown_field_type",
          pluginId,
          `${what} names unknown field types: ${unknown.join(", ")}`,
        );
      }
    };
    const named = [
      ...[...this.panels.values()].map((panel) => ({ ...panel, when: panel.declaration.when })),
      ...this.viewTypes.values(),
    ];
    for (const { attributeRefs, localId, pluginId, when } of named) {
      require(pluginId, `"${localId}"`, when?.attributeTypes ?? []);
      for (const [key, field] of attributeRefs) {
        require(pluginId, `"${localId}" option "${key}"`, field.types);
      }
    }
  }

  /** 8: the result, frozen shallowly (never a zod schema). */
  build(): PluginRegistry {
    const handlers = this.eventHandlers;
    return Object.freeze({
      eventHandlers: Object.freeze({
        "attribute.created": Object.freeze(handlers["attribute.created"]),
        "record.created": Object.freeze(handlers["record.created"]),
        "record.deleted": Object.freeze(handlers["record.deleted"]),
        "record.updated": Object.freeze(handlers["record.updated"]),
      }),
      fieldTypes: this.fieldTypes,
      panels: this.panels,
      plugins: this.plugins,
      templates: Object.freeze(this.templates),
      viewTypes: this.viewTypes,
    });
  }
}

/**
 * Pure: runs each setup once, validates (PluginLoadError), freezes shallowly. No global state.
 * `servers` names each manifest's server entry or null, so the order and the manifest identity
 * check both have their source.
 */
export const createPluginRegistry = (
  manifests: readonly PluginManifest[],
  servers: Readonly<Record<string, PluginServerDefinition | null>>,
): PluginRegistry => {
  const entries = new Map(Object.entries(servers));
  checkListed(manifests, entries);
  const builder = new RegistryBuilder();
  for (const [rank, manifest] of manifests.entries()) {
    const collected = loadPlugin(
      entries.get(manifest.id) ?? null,
      manifest,
      rank,
      builder.eventHandlers,
    );
    builder.plugins.set(manifest.id, collected.plugin);
    builder.addFieldTypes(collected);
    builder.addViewTypesAndPanels(collected);
    builder.addTemplatesAndKinds(collected);
  }
  builder.checkFieldTypeNames();
  return builder.build();
};

let registry: PluginRegistry | null = null;

/** The app's registry, built on first use from @repo/bundled-plugins. */
export const getPluginRegistry = (): PluginRegistry => {
  registry ??= createPluginRegistry(BUNDLED_MANIFESTS, BUNDLED_SERVERS);
  return registry;
};

/** The registry a caller passed (tests run their own plugins), else the app's. */
export const registryOf = (options: { registry?: PluginRegistry }) =>
  options.registry ?? getPluginRegistry();

/**
 * The registered field type of a stored `attribute.type`, or null (a type no bundled plugin
 * declares any more).
 */
export const registeredFieldType = (type: string, from: PluginRegistry = getPluginRegistry()) =>
  from.fieldTypes.get(type) ?? null;
