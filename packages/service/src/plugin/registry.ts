import { ORPCError } from "@orpc/server";
import { BUNDLED_MANIFESTS } from "@repo/bundled-plugins/manifests";
import { BUNDLED_SERVERS } from "@repo/bundled-plugins/server";
import { accessAt } from "@repo/contract";
import type { PluginActionSummary } from "@repo/contract/action/action-schema";
import type { FieldRefOption } from "@repo/contract/field/field-ref";
import {
  FIELD_REF_KEY,
  fieldRefOptions,
  fieldRefOptionsOfJsonSchema,
} from "@repo/contract/field/field-ref";
import type { PluginContributionSummary } from "@repo/contract/plugin/plugin-schema";
import { mapSlots, slotRoleOf } from "@repo/contract/plugin/template-slots";
import type { ContributionKind, PluginTier } from "@repo/contract/plugin/type-id";
import { contributionId } from "@repo/contract/plugin/type-id";
import { checkWorkspacePluginManifest } from "@repo/contract/plugin/workspace-plugin-schema";
import type { JsonObject, JsonValue } from "@repo/contract/value/value-schema";
import { isJsonObject, jsonObjectSchema, jsonValueSchema } from "@repo/contract/value/value-schema";
import {
  documentInCurrentFormat,
  workspaceDocumentSchema,
} from "@repo/contract/workspace/workspace-document";
import type { DemoContribution, DemoServerBinding } from "@repo/plugin-sdk/contributions/demos";
import type { PanelContribution } from "@repo/plugin-sdk/contributions/panels";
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

import { firstIssueText } from "../errors.ts";
import { registeredFieldType } from "../field/field-types.ts";
import type { RegisteredViewType } from "../view/view-types.ts";
import { inputJsonSchema } from "./json-schema.ts";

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

export interface RegisteredDemo extends RegisteredContributionBase {
  binding: DemoServerBinding;
  declaration: DemoContribution;
}

interface RegisteredAction {
  summary: PluginActionSummary;
  prepare: (
    input: JsonObject,
  ) => (args: { ctx: PluginContext; target: ResolvedTarget }) => Promise<ActionOutcome>;
}

export interface LoadedPlugin {
  contributions: PluginContributionSummary[];
  actions: ReadonlyMap<string, RegisteredAction>;
  manifest: PluginManifest;
  rank: number;
}

export interface PluginRegistry {
  panels: ReadonlyMap<string, RegisteredPanel>;
  plugins: ReadonlyMap<string, LoadedPlugin>;
  demos: readonly RegisteredDemo[];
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

const refMarks: (value: JsonValue) => number = (value) => {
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

const actionInputOf = (pluginId: string, actionId: string, input: z.ZodObject) => {
  try {
    return inputJsonSchema(input);
  } catch (error) {
    throw loadError(
      "bad_action_input",
      pluginId,
      `action "${actionId}" input has no JSON Schema (${String(error)})`,
    );
  }
};

const loadPlugin = (
  definition: PluginServerDefinition | null,
  manifest: PluginManifest,
  rank: number,
) => {
  const pluginId = manifest.id;

  const actions = Object.entries(definition?.actions ?? {}).map(
    ([id, action]) =>
      [
        id,
        {
          summary: {
            description: action.description,
            icon: action.icon,
            id,
            input: actionInputOf(pluginId, id, action.input),
            pluginId,
            requires: [...(action.requires ?? [])],
            target: action.target,
            title: action.title,
          },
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
        },
      ] satisfies [string, RegisteredAction],
  );

  return {
    actions: new Map(actions),
    contributions: [],
    manifest,
    rank,
  } satisfies LoadedPlugin;
};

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
  readonly demos: RegisteredDemo[] = [];
  readonly viewTypes = new Map<string, RegisteredViewType>();
  private readonly fullIds = new Map<ContributionKind, Set<string>>();

  claim(plugin: LoadedPlugin, kind: ContributionKind, localId: string) {
    const { manifest, rank } = plugin;
    const pluginId = manifest.id;
    const id = contributionId(manifest, kind, localId);
    const claimed = this.fullIds.get(kind) ?? new Set<string>();

    if (claimed.has(id)) {
      throw loadError("duplicate_id", pluginId, `${kind} "${id}" is declared by another plugin`);
    }

    claimed.add(id);
    this.fullIds.set(kind, claimed);

    return { id, pluginId, pluginName: manifest.name, tier: manifest.tier, rank };
  }

  add(plugin: LoadedPlugin, definition: PluginServerDefinition | null) {
    const { manifest, contributions } = plugin;
    this.plugins.set(manifest.id, plugin);

    for (const form of manifest.contributes.dataSourceTypes ?? []) {
      const { id } = this.claim(plugin, "dataSourceTypes", form.id);
      contributions.push({
        kind: "dataSourceTypes",
        id,
        title: form.title,
        icon: form.icon,
        description: form.description,
      });
    }

    for (const declaration of manifest.contributes.panels ?? []) {
      const base = this.claim(plugin, "panels", declaration.id);
      const { options } = declaration;
      const what = `panel "${declaration.id}"`;

      if (options && !options.safeParse({}).success) {
        throw loadError("bad_options_schema", manifest.id, `${what} options don't parse {}`);
      }

      const optionsSchema = options ? optionsJsonSchema(manifest.id, what, options) : null;
      this.panels.set(base.id, {
        ...base,
        fieldRefs: options ? fieldRefOptions(options) : new Map(),
        declaration,
        optionsSchema,
      });
      contributions.push({
        kind: "panels",
        id: base.id,
        title: declaration.title,
        icon: declaration.icon,
        description: declaration.description ?? null,
        place: declaration.place,
        options: optionsSchema,
        fieldTypes: [...(declaration.when?.fieldTypes ?? [])],
        default: declaration.default ?? null,
      });
    }

    this.addDemos(plugin, definition);
    this.addViews(plugin);
  }

  addDemos(plugin: LoadedPlugin, definition: PluginServerDefinition | null) {
    const { manifest, contributions } = plugin;

    for (const declaration of manifest.contributes.demos ?? []) {
      const base = this.claim(plugin, "demos", declaration.id);
      const binding = definition?.demos?.[declaration.id];

      if (!binding) {
        throw loadError(
          "unbound_contribution",
          manifest.id,
          `demo "${declaration.id}" is never bound`,
        );
      }

      this.demos.push({ ...base, binding, declaration });
      contributions.push({
        kind: "demos",
        id: base.id,
        title: declaration.title,
        icon: declaration.icon,
        description: declaration.description,
        tables: [...declaration.tables],
      });
    }
  }

  addViews(plugin: LoadedPlugin) {
    const { manifest, contributions } = plugin;

    for (const declaration of manifest.contributes.viewTypes ?? []) {
      const base = this.claim(plugin, "viewTypes", declaration.id);

      const optionsSchema = optionsJsonSchema(
        manifest.id,
        `view type "${declaration.id}"`,
        declaration.options,
      );

      this.viewTypes.set(base.id, {
        ...base,
        declaration,
        optionsSchema,
        fieldRefs: fieldRefOptions(declaration.options),
      });
      contributions.push({
        kind: "viewTypes",
        id: base.id,
        title: declaration.title,
        icon: declaration.icon,
        description: declaration.description,
        options: optionsSchema,
        fieldTypes: [...(declaration.when?.fieldTypes ?? [])],
      });
    }
  }

  checkDemos() {
    for (const { binding, declaration, pluginId } of this.demos) {
      const fail = (detail: string) =>
        loadError("bad_demo", pluginId, `demo "${declaration.id}" ${detail}`);

      const tables = new Set(declaration.tables);
      const { bindings, document } = binding.template;

      const unknown = Object.entries(bindings).find(
        ([role, table]) => !role.includes(".") && !tables.has(table),
      );

      if (unknown) {
        throw fail(`binds ${unknown[0]} to "${unknown[1]}", a table it doesn't declare`);
      }

      const bound = jsonObjectSchema.parse(
        mapSlots(document, (slot) => {
          const role = slot === null ? undefined : slotRoleOf(slot);

          const ref =
            slot === null ? undefined : bindings["$object" in slot ? (role ?? "") : slot.$field];

          if (ref === undefined) {
            throw fail(`has a slot its bindings don't fill: ${JSON.stringify(slot)}`);
          }

          return ref;
        }),
      );

      const checked = workspaceDocumentSchema.safeParse(documentInCurrentFormat(bound));

      if (!checked.success) {
        throw fail(`has a document that doesn't check: ${firstIssueText(checked.error)}`);
      }

      const plugin = (checked.data.plugins ?? [])
        .map((manifest) => checkWorkspacePluginManifest(manifest, accessAt))
        .find((result) => !result.ok);

      if (plugin && !plugin.ok) {
        throw fail(
          `has a plugin that doesn't check: ${plugin.diagnostics.map(({ message, path }) => `${path}: ${message}`).join("; ")}`,
        );
      }

      const view = (checked.data.views ?? []).find(({ type }) => !this.viewTypes.has(type));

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
      demos: Object.freeze(this.demos),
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
    builder.add(loadPlugin(definition, manifest, rank), definition);
  }

  builder.checkFieldTypeNames();
  builder.checkDemos();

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
