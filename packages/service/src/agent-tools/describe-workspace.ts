import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { OPERATORS_BY_VARIANT } from "@repo/contract/crm/filter-schema";
import type { JsonObject } from "@repo/contract/crm/value-schema";
import type { ObjectWithSchema } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { z } from "zod";

import { getObject, listObjects } from "../crm/objects";
import type { RuntimeOptions } from "../plugins/runtime";
import { listPluginActionsByTarget } from "../plugins/runtime";
import { resolveFieldType } from "../plugins/registry";
import { hasScope } from "../workspace/workspace-context";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { defineAgentTool } from "./agent-tool";
import { compactValue, truncateText } from "./compact";
import { objectReference, RELATIVE_DATE_HELP } from "./references";

/** A workspace overview stays readable: at most this many objects... */
const MAX_OBJECTS = 50;
/** ...with this many attributes each (one object asked for by name shows all of them)... */
const MAX_ATTRIBUTES = 60;
const MAX_ATTRIBUTES_ONE_OBJECT = 300;
/** ...and this many select options per attribute. */
const MAX_OPTIONS = 30;
const DESCRIPTION_LIMIT = 300;

const describeAttribute = (attribute: Attribute, slugsById: ReadonlyMap<string, string>) => {
  const described: JsonObject = {
    filter: resolveFieldType(attribute.type)?.filterVariant ?? "none",
    label: attribute.label,
    slug: attribute.slug,
    type: attribute.type,
  };
  if (attribute.description) {
    described.description = truncateText(attribute.description, DESCRIPTION_LIMIT);
  }
  if (attribute.isReadOnly || attribute.isSystem) {
    described.readOnly = true;
  }
  if (!attribute.isNullable && !attribute.isSystem) {
    described.required = true;
  }
  if (attribute.isArray) {
    described.multiple = true;
  }
  if (attribute.storage === "overlay") {
    // Overlay values live in dataembed, not the source table: filterable, not sortable.
    described.sortable = false;
  }
  const { options, reference, plugin, currency } = attribute.config;
  if (options && options.length > 0) {
    described.options = options
      .slice(0, MAX_OPTIONS)
      .map((option) =>
        option.label === option.value ? option.value : `${option.value} (${option.label})`,
      );
  }
  if (reference) {
    described.references = slugsById.get(reference.targetObjectId) ?? reference.targetObjectId;
  }
  if (currency) {
    described.currency = currency;
  }
  if (plugin) {
    described.config = compactValue(plugin, DESCRIPTION_LIMIT);
  }
  return described;
};

const describeObject = (
  schema: ObjectWithSchema,
  slugsById: ReadonlyMap<string, string>,
  maxAttributes: number,
): JsonObject => {
  const { object } = schema;
  const attributes = schema.attributes.filter((attribute) => !attribute.isHidden);
  const label = schema.attributes.find((attribute) => attribute.id === object.labelAttributeId);
  const described: JsonObject = {
    attributes: attributes
      .slice(0, maxAttributes)
      .map((attribute) => describeAttribute(attribute, slugsById)),
    canCreate: object.canInsert,
    canDelete: object.canDelete,
    canUpdate: object.canUpdate,
    dataSourceId: object.dataSourceId,
    id: object.id,
    labelAttribute: label?.slug ?? null,
    name: object.labelPlural,
    singular: object.labelSingular,
    slug: object.slug,
    views: schema.views.map((view) => ({ id: view.id, name: view.name })),
  };
  if (object.description) {
    described.description = truncateText(object.description, DESCRIPTION_LIMIT);
  }
  if (object.approxRows !== null) {
    described.approxRecords = object.approxRows;
  }
  if (object.primaryKey === null) {
    described.note = "No primary key: records can be listed but not opened or changed.";
  }
  if (attributes.length > maxAttributes) {
    described.moreAttributes = `${attributes.length - maxAttributes} more; call describe_workspace with object "${object.slug}" for all of them.`;
  }
  return described;
};

const describeActions = (
  actions: readonly { action: PluginActionInfo; object: string | null }[],
) => {
  const byKey = new Map<string, { action: PluginActionInfo; objects: string[] }>();
  for (const { action, object } of actions) {
    const key = `${action.pluginId}/${action.id}`;
    const entry = byKey.get(key) ?? { action, objects: [] };
    if (object) {
      entry.objects.push(object);
    }
    byKey.set(key, entry);
  }
  return [...byKey.values()].map(({ action, objects }) => {
    const described: JsonObject = {
      actionId: action.id,
      description: action.description,
      input: action.input,
      pluginId: action.pluginId,
      target: action.target,
      title: action.title,
    };
    if (objects.length > 0) {
      described.objects = objects;
    }
    if (action.attributeTypes.length > 0) {
      described.attributeTypes = action.attributeTypes;
    }
    return described;
  });
};

/**
 * Workspace actions plus each object's actions, for the plugins the caller may run — one runtime
 * call, so each plugin's readiness is checked once however many objects there are.
 */
export const agentActions = async (
  workspace: WorkspaceContext,
  objectSlugs: readonly string[],
  options: RuntimeOptions = {},
) => {
  if (!hasScope(workspace, "plugins:run")) {
    return null;
  }
  const targets = [null, ...objectSlugs];
  const lists = await listPluginActionsByTarget(workspace, { forAgents: true, targets }, options);
  return describeActions(
    lists.flatMap((actions, index) =>
      actions.map((action) => ({ action, object: targets[index] ?? null })),
    ),
  );
};

/** Data sources the objects live in: the managed database, or a connected Postgres. */
const describeDataSources = (schemas: readonly ObjectWithSchema[]) => {
  const bySource = new Map<string, { kind: string; objects: string[]; writable: boolean }>();
  for (const { object } of schemas) {
    const entry = bySource.get(object.dataSourceId) ?? {
      kind: object.origin === "managed" ? "managed" : "postgres",
      objects: [],
      writable: false,
    };
    entry.objects.push(object.slug);
    entry.writable ||= object.canInsert || object.canUpdate || object.canDelete;
    bySource.set(object.dataSourceId, entry);
  }
  return [...bySource].map(([id, entry]) => ({ id, ...entry }));
};

const filterOperators = (): JsonObject =>
  Object.fromEntries(
    Object.entries(OPERATORS_BY_VARIANT).map(([variant, operators]) => [variant, [...operators]]),
  );

const describeWorkspaceInput = z.object({
  object: objectReference
    .optional()
    .describe("Describe only this object (slug or id), with all of its attributes"),
});

export const describeWorkspace = defineAgentTool({
  description: [
    "Describes the CRM workspace: its objects (tables such as People, Companies, Deals) with their attributes (slug, label, type, select options, references), saved views, the data sources they live in, and the plugin actions you can run with run_action.",
    "Call it first in a session, before querying or changing records, and refer to attributes by the slugs it lists.",
    "Each attribute's `filter` names its filter variant; `filterOperators` lists the operators each variant accepts; `dateFilters` says what relative dates match (use isBetween with explicit dates for ranges).",
  ].join(" "),
  effects: { destructive: false, idempotent: true, openWorld: false, writes: false },
  execute: async (workspace, input) => {
    const { objects } = await listObjects(workspace);
    const refs = input.object
      ? [input.object.toLowerCase()]
      : objects.slice(0, MAX_OBJECTS).map((object) => object.id);
    const schemas = await Promise.all(refs.map((ref) => getObject(workspace, ref)));
    const slugsById = new Map(objects.map((object) => [object.id, object.slug]));
    const maxAttributes = input.object ? MAX_ATTRIBUTES_ONE_OBJECT : MAX_ATTRIBUTES;
    const described: JsonObject = {
      dataSources: describeDataSources(schemas),
      dateFilters: RELATIVE_DATE_HELP,
      filterOperators: filterOperators(),
      objects: schemas.map((schema) => describeObject(schema, slugsById, maxAttributes)),
      recordLinks:
        "Records open in the app at their `path` (/objects/<object slug>/<record id>); link them as markdown.",
    };
    const actions = await agentActions(
      workspace,
      schemas.map((schema) => schema.object.slug),
    );
    if (actions) {
      described.actions = actions;
    }
    if (!input.object && objects.length > MAX_OBJECTS) {
      described.moreObjects = `${objects.length - MAX_OBJECTS} more objects not shown.`;
    }
    return described;
  },
  inputSchema: describeWorkspaceInput,
  label: (input) => (input.object ? `Describe ${input.object}` : "Describe the workspace"),
  name: "describe_workspace",
  scope: "schema:read",
  title: "Describe the workspace",
});
