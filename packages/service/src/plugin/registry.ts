import { ORPCError } from "@orpc/server";
import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { BUNDLED_SERVERS } from "@repo/bundled-plugins/server";
import type { ActionTargetKind } from "@repo/contract/action/action-schema";
import type { FieldRefOption } from "@repo/contract/field/field-ref";
import {
  FIELD_REF_KEY,
  fieldRefOptions,
  fieldRefOptionsOfJsonSchema,
} from "@repo/contract/field/field-ref";
import type { IconName } from "@repo/contract/icon";
import type { RecordWrite } from "@repo/contract/object/object-schema";
import type { ContributionKind, PluginTier } from "@repo/contract/plugin/type-id";
import { contributionId } from "@repo/contract/plugin/type-id";
import { themeContributionSchema } from "@repo/contract/theme/theme-schema";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { isJsonObject, jsonObjectSchema, jsonValueSchema } from "@repo/contract/value/value-schema";
import type { PanelContribution } from "@repo/plugin-sdk/contributions/panels";
import type {
  SampleContribution,
  SampleServerBinding,
} from "@repo/plugin-sdk/contributions/samples";
import type { PluginLoadErrorCode } from "@repo/plugin-sdk/errors";
import { PluginLoadError } from "@repo/plugin-sdk/errors";
import type { PluginManifest } from "@repo/plugin-sdk/manifest";
import type {
  ActionOutcome,
  PluginContext,
  PluginServerDefinition,
  ResolvedTarget,
} from "@repo/plugin-sdk/server";
import { z } from "zod";

import { firstIssueText } from "../errors";
import { registeredFieldType } from "../field/field-types";
import type { RegisteredViewType } from "../view/view-types";
import { toRegisteredViewType } from "../view/view-types";
import { inputJsonSchema } from "./json-schema";

export interface RegisteredContributionBase {
  id: string;
  pluginId: string;
  pluginName: string;
  rank: number;
  tier: PluginTier;
}

export interface RegisteredPanel extends RegisteredContributionBase {
  fieldRefs: ReadonlyMap<string, FieldRefOption>;
  declaration: PanelContribution;
  optionsSchema: JsonObject | null;
}

export interface RegisteredSample extends RegisteredContributionBase {
  binding: SampleServerBinding;
  declaration: SampleContribution;
}

export interface RegisteredAction {
  description: string;
  icon: IconName;
  id: string;
  input: z.ZodObject;
  pluginId: string;
  prepare: (
    input: JsonObject,
  ) => (args: { ctx: PluginContext; target: ResolvedTarget }) => Promise<ActionOutcome>;
  requires: readonly RecordWrite[];
  target: ActionTargetKind;
  title: string;
}

export interface LoadedPlugin {
  actions: ReadonlyMap<string, RegisteredAction>;
  instructions: ((args: { ctx: PluginContext }) => Promise<string | null>) | null;
  manifest: PluginManifest;
  rank: number;
}

export interface PluginRegistry {
  panels: ReadonlyMap<string, RegisteredPanel>;
  plugins: ReadonlyMap<string, LoadedPlugin>;
  samples: readonly RegisteredSample[];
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

const refMarks: (value: JsonValue) => number = (value: JsonValue) => {
  if (Array.isArray(value)) {
    return value.reduce<number>((count, item) => count + refMarks(item), 0);
  }

  if (!isJsonObject(value)) {
    return 0;
  }

  return Object.entries(value).reduce<number>(
    (count, [key, item]) => count + (key === FIELD_REF_KEY ? 1 : refMarks(item)),
    0,
  );
};

const propertiesSchema = z.object({ properties: z.record(z.string(), jsonValueSchema) });

const fieldRefProblem = (json: JsonObject) => {
  const refs = fieldRefOptionsOfJsonSchema(json);

  if (refMarks(json) !== refs.size) {
    return "a fieldRef is nested; references go at the top level only";
  }

  const properties = propertiesSchema.safeParse(json);

  for (const [key, ref] of refs) {
    const property = properties.success ? properties.data.properties[key] : undefined;

    if (!ref.many && property !== undefined && isJsonObject(property) && "default" in property) {
      return `the single reference "${key}" has a default`;
    }
  }

  return null;
};

const optionsJsonSchema = (pluginId: string, what: string, options: z.ZodObject) => {
  let json: JsonObject;

  try {
    json = inputJsonSchema(options);
  } catch (error) {
    throw loadError(
      "bad_options_schema",
      pluginId,
      `${what} options have no JSON Schema (${String(error)})`,
    );
  }

  const problem = fieldRefProblem(json);

  if (problem !== null && problem !== "") {
    throw loadError("bad_options_schema", pluginId, `${what} options: ${problem}`);
  }

  return json;
};

const checkSettings = (manifest: PluginManifest) => {
  const fail = (detail: string) => loadError("bad_settings_schema", manifest.id, detail);
  const defaults = manifest.settings.safeParse({});

  if (!defaults.success || !jsonObjectSchema.safeParse(defaults.data).success) {
    throw fail("its settings don't parse {} to JSON: give every key a default or make it optional");
  }

  try {
    inputJsonSchema(manifest.settings);
  } catch (error) {
    throw fail(`its settings have no JSON Schema (${String(error)})`);
  }
};

const checkActionInput = (pluginId: string, actionId: string, input: z.ZodObject) => {
  try {
    inputJsonSchema(input);
  } catch (error) {
    throw loadError(
      "bad_action_input",
      pluginId,
      `action "${actionId}" input has no JSON Schema (${String(error)})`,
    );
  }
};

interface Collected {
  definition: PluginServerDefinition | null;
  plugin: LoadedPlugin;
}

const loadPlugin = (
  definition: PluginServerDefinition | null,
  manifest: PluginManifest,
  rank: number,
) => {
  const pluginId = manifest.id;

  const actions = Object.entries(definition?.actions ?? {}).map(([id, action]) => {
    checkActionInput(pluginId, id, action.input);

    return [
      id,
      {
        description: action.description,
        icon: action.icon,
        id,
        input: action.input,
        pluginId,
        prepare: (input) => {
          const parsed = action.input.safeParse(input);

          if (!parsed.success) {
            throw invalidActionInput(action.title, parsed.error);
          }

          return async ({ ctx, target }) => {
            if (target.kind !== action.target) {
              throw new Error(
                `"${action.title}" runs on a ${action.target} target, not a ${target.kind} one.`,
              );
            }

            return await action.execute({ ctx, input: parsed.data, target });
          };
        },
        requires: action.requires ?? [],
        target: action.target,
        title: action.title,
      },
    ] satisfies [string, RegisteredAction];
  });

  return {
    actions: new Map(actions),
    instructions: definition?.instructions ?? null,
    manifest,
    rank,
  } satisfies LoadedPlugin;
};

const baseOf = (plugin: LoadedPlugin, kind: ContributionKind, localId: string) => ({
  id: contributionId(plugin.manifest, kind, localId),
  pluginId: plugin.manifest.id,
  pluginName: plugin.manifest.name,
  rank: plugin.rank,
  tier: plugin.manifest.tier,
});

const requireFieldTypes = (pluginId: string, what: string, types: readonly string[]) => {
  const unknown = types.filter((type) => registeredFieldType(type) === null);

  if (unknown.length > 0) {
    throw loadError(
      "unknown_field_type",
      pluginId,
      `${what} names unknown field types: ${unknown.join(", ")}`,
    );
  }
};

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

class RegistryBuilder {
  readonly panels = new Map<string, RegisteredPanel>();
  readonly plugins = new Map<string, LoadedPlugin>();
  readonly samples: RegisteredSample[] = [];
  readonly viewTypes = new Map<string, RegisteredViewType>();
  private readonly fullIds = new Map<ContributionKind, Set<string>>();

  claim(kind: ContributionKind, pluginId: string, id: string) {
    const claimed = this.fullIds.get(kind) ?? new Set<string>();

    if (claimed.has(id)) {
      throw loadError("duplicate_id", pluginId, `${kind} "${id}" is declared by another plugin`);
    }

    claimed.add(id);
    this.fullIds.set(kind, claimed);
  }

  addViewTypesAndPanels({ plugin }: Collected) {
    const { manifest } = plugin;

    for (const declaration of manifest.contributes.viewTypes ?? []) {
      const base = baseOf(plugin, "viewTypes", declaration.id);
      this.claim("viewTypes", manifest.id, base.id);
      const what = `view type "${declaration.id}"`;
      const optionsSchema = optionsJsonSchema(manifest.id, what, declaration.options);
      this.viewTypes.set(base.id, toRegisteredViewType({ ...base, optionsSchema }, declaration));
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
        fieldRefs: options ? fieldRefOptions(options) : new Map(),
        declaration,
        optionsSchema: options ? optionsJsonSchema(manifest.id, what, options) : null,
      });
    }
  }

  addSamplesAndDataSourceTypes({ definition, plugin }: Collected) {
    const { manifest } = plugin;

    for (const declaration of manifest.contributes.samples ?? []) {
      const base = baseOf(plugin, "samples", declaration.id);
      this.claim("samples", manifest.id, base.id);
      const binding = definition?.samples?.[declaration.id];

      if (!binding) {
        throw loadError(
          "unbound_contribution",
          manifest.id,
          `sample "${declaration.id}" is never bound`,
        );
      }

      this.samples.push({ ...base, binding, declaration });
    }

    for (const declaration of manifest.contributes.themes ?? []) {
      if (!themeContributionSchema.safeParse(declaration).success) {
        throw loadError("invalid_manifest", manifest.id, `theme "${declaration.id}" doesn't parse`);
      }

      if (manifest.contributes.panels?.some((panel) => panel.id === declaration.id) === true) {
        throw loadError(
          "duplicate_id",
          manifest.id,
          `theme "${declaration.id}" shares its id with a panel: a layout op names either by it`,
        );
      }

      this.claim("themes", manifest.id, contributionId(manifest, "themes", declaration.id));
    }

    for (const declaration of manifest.contributes.dataSourceTypes ?? []) {
      this.claim(
        "dataSourceTypes",
        manifest.id,
        contributionId(manifest, "dataSourceTypes", declaration.id),
      );
    }
  }

  checkSamples() {
    for (const { binding, declaration, pluginId } of this.samples) {
      const fail = (detail: string) =>
        loadError("bad_sample", pluginId, `sample "${declaration.id}" ${detail}`);

      const tables = new Set(declaration.tables);

      const named = [
        ...Object.keys(binding.objects ?? {}),
        ...Object.keys(binding.fields ?? {}).map((key) => key.split(".")[0] ?? key),
        ...(binding.views ?? []).map((view) => view.table),
      ];

      const unknown = named.find((table) => !tables.has(table));

      if (unknown !== undefined) {
        throw fail(`names the table "${unknown}", which it doesn't declare`);
      }

      const view = (binding.views ?? []).find(({ type }) => !this.viewTypes.has(type));

      if (view) {
        throw fail(
          `has the view "${view.name}" of the type "${view.type}", which no plugin declares`,
        );
      }
    }
  }

  checkFieldTypeNames() {
    const named = [...this.panels.values(), ...this.viewTypes.values()];

    for (const { fieldRefs, declaration, pluginId } of named) {
      requireFieldTypes(pluginId, `"${declaration.id}"`, declaration.when?.fieldTypes ?? []);

      for (const [key, field] of fieldRefs) {
        requireFieldTypes(pluginId, `"${declaration.id}" option "${key}"`, field.types);
      }
    }
  }

  build() {
    return Object.freeze({
      panels: this.panels,
      plugins: this.plugins,
      samples: Object.freeze(this.samples),
      viewTypes: this.viewTypes,
    });
  }
}

export const createPluginRegistry = (
  manifests: readonly PluginManifest[],
  servers: Readonly<Record<string, PluginServerDefinition | null>>,
) => {
  const entries = new Map(Object.entries(servers));
  checkListed(manifests, entries);
  const builder = new RegistryBuilder();

  for (const [rank, manifest] of manifests.entries()) {
    const definition = entries.get(manifest.id) ?? null;
    const collected = { definition, plugin: loadPlugin(definition, manifest, rank) };
    builder.plugins.set(manifest.id, collected.plugin);
    builder.addViewTypesAndPanels(collected);
    builder.addSamplesAndDataSourceTypes(collected);
  }

  builder.checkFieldTypeNames();
  builder.checkSamples();

  return builder.build();
};

let registry: PluginRegistry | null = null;

export const getPluginRegistry = () => {
  registry ??= createPluginRegistry(BUNDLED_MANIFESTS, BUNDLED_SERVERS);

  return registry;
};

export interface RegistryOptions {
  registry?: PluginRegistry;
}

export const registryOf = (options: RegistryOptions) => options.registry ?? getPluginRegistry();
