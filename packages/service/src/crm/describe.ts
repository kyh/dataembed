/**
 * `workspace.describe`: the workspace as an agent starts from it. Objects with their attributes
 * by slug (hidden and missing ones flagged, each with its table or column for SQL), views, the data sources, the plugin actions the
 * caller may run, and the filter help (operators per variant, references by record id, what
 * relative dates match) every filter-taking tool relies on, so that help is served once here
 * instead of in each tool's schema. The overview shortens long parts and says so; one object
 * described is told in full.
 */
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { selectOptionText } from "@repo/contract/crm/select-options";
import type { View } from "@repo/contract/crm/view-schema";
import {
  OPERATORS_BY_VARIANT,
  REFERENCE_OPERATORS,
  RELATIVE_DATE_HELP,
} from "@repo/contract/crm/filter-schema";
import type { CrmObject, ObjectWithSchema } from "@repo/contract/object/object-schema";
import type { PluginActionInfo } from "@repo/contract/plugin/plugin-schema";
import { truncate } from "@repo/contract/text";
import type {
  DescribedAction,
  DescribedAttribute,
  DescribedDataSource,
  DescribedObject,
  DescribedView,
  DescribedViewType,
  DescribeWorkspaceInput,
  ShortenedPart,
  WorkspaceDescription,
} from "@repo/contract/workspace/describe-schema";

import { db } from "@repo/db/drizzle-client";

import { enabledPluginIds } from "../plugins/installation-store";
import type { RegistryOptions } from "../plugins/registry";
import { getPluginRegistry } from "../plugins/registry";
import { listPluginActionsByTarget } from "../plugins/runtime";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope } from "../workspace/workspace-context";
import { listDataSources } from "./data-sources";
import { toAttribute } from "./dto";
import { loadAttributeRowsByObject } from "./metadata";
import { getObject, listObjects } from "./objects";
import { describeViewType } from "./view-types";
import { listViewsByObject } from "./views";

/** A workspace overview stays readable: at most this many objects... */
const MAX_OBJECTS = 50;
/** ...with this many attributes each (one object asked for by name shows all of them)... */
const MAX_ATTRIBUTES = 60;
const MAX_ATTRIBUTES_ONE_OBJECT = 300;
/** ...this many select options per attribute... */
const MAX_OPTIONS = 30;
/** ...and attribute descriptions and plugin configs cut to this many characters. */
const TEXT_LIMIT = 300;

/**
 * How much of an attribute is told: everything (one object described, `objects.get`), or the
 * workspace overview's short form, which says what it shortened (`truncated`).
 */
type AttributeDetail = "full" | "overview";

/**
 * The flags that hold for an attribute, left out when they don't. What its values allow is the
 * attribute's own (`writable`, `sortable`), as the record service decides it.
 */
const flagsOf = (attribute: Attribute): Partial<DescribedAttribute> => {
  const flags: Partial<DescribedAttribute> = {};
  if (attribute.drift === "missing") {
    flags.missing = true;
  }
  if (attribute.isHidden) {
    flags.hidden = true;
  }
  const { create, update } = attribute.writable;
  if (!create && !update) {
    flags.readOnly = true;
  } else if (!update) {
    flags.createOnly = true;
  }
  if (!attribute.isNullable && !attribute.hasDefault) {
    flags.required = true;
  }
  if (attribute.isArray) {
    flags.multiple = true;
  }
  if (!attribute.sortable) {
    flags.sortable = false;
  }
  return flags;
};

/** Which operators it takes (`filterOperators`); null when it can't be filtered. */
const describedFilterOf = ({ filterVariant, type }: Attribute) => {
  if (filterVariant === null) {
    return null;
  }
  return type === "record_reference" ? "reference" : filterVariant;
};

/**
 * The parts of an attribute that can be long (its description, options, AI prompt and plugin
 * config), whole or, for the overview, shortened with what was shortened named in `truncated`.
 */
const longPartsOf = (
  attribute: Attribute,
  detail: AttributeDetail,
): Partial<DescribedAttribute> => {
  const parts: Partial<DescribedAttribute> = {};
  const shortened: ShortenedPart[] = [];
  const short = detail === "overview";
  const { description } = attribute;
  if (description) {
    parts.description = short ? truncate(description, TEXT_LIMIT) : description;
    if (parts.description !== description) {
      shortened.push("description");
    }
  }
  const { ai, options, plugin } = attribute.config;
  if (ai) {
    parts.aiPrompt = short ? truncate(ai.prompt, TEXT_LIMIT) : ai.prompt;
    if (parts.aiPrompt !== ai.prompt) {
      shortened.push("aiPrompt");
    }
  }
  if (options && options.length > 0) {
    const told = short ? options.slice(0, MAX_OPTIONS) : options;
    parts.options = told.map(selectOptionText);
    if (told.length < options.length) {
      shortened.push("options");
    }
  }
  if (plugin) {
    const text = JSON.stringify(plugin);
    const cutShort = short && text.length > TEXT_LIMIT;
    parts.config = cutShort ? truncate(text, TEXT_LIMIT) : plugin;
    if (cutShort) {
      shortened.push("config");
    }
  }
  if (shortened.length > 0) {
    parts.truncated = shortened;
  }
  return parts;
};

/**
 * One attribute as agents name and use it (shared with `objects.get`'s agent presentation).
 * `slugsById` names the object a reference points at.
 */
export const describeAttribute = (
  attribute: Attribute,
  slugsById: ReadonlyMap<string, string>,
  detail: AttributeDetail,
): DescribedAttribute => {
  const described: DescribedAttribute = {
    column: attribute.columnName,
    label: attribute.label,
    slug: attribute.slug,
    type: attribute.type,
    ...flagsOf(attribute),
    ...longPartsOf(attribute, detail),
  };
  const filter = describedFilterOf(attribute);
  if (filter !== null) {
    described.filter = filter;
  }
  const { currency, reference } = attribute.config;
  if (reference) {
    described.references = slugsById.get(reference.targetObjectId) ?? reference.targetObjectId;
  }
  if (currency) {
    described.currency = currency;
  }
  return described;
};

/** A view as agents name it: its type, and only the flags that hold. */
const describeView = (view: View): DescribedView => {
  const described: DescribedView = { id: view.id, name: view.name, type: view.type };
  if (view.typeState !== "available") {
    described.typeState = view.typeState;
  }
  return described;
};

/** The view types `views_create` takes in the workspace: those whose plugin is on. */
const describeViewTypes = async (organizationId: string): Promise<DescribedViewType[]> => {
  const registry = getPluginRegistry();
  const enabled = await enabledPluginIds(organizationId, registry);
  return [...registry.viewTypes.values()]
    .filter((viewType) => enabled.has(viewType.pluginId))
    .map(describeViewType);
};

const describeObject = (
  schema: ObjectWithSchema,
  context: {
    dataSourceNames: ReadonlyMap<string, string>;
    detail: AttributeDetail;
    slugsById: ReadonlyMap<string, string>;
  },
): DescribedObject => {
  const maxAttributes = context.detail === "full" ? MAX_ATTRIBUTES_ONE_OBJECT : MAX_ATTRIBUTES;
  const { attributes, object, views } = schema;
  const label = attributes.find((attribute) => attribute.id === object.labelAttributeId);
  const described: DescribedObject = {
    attributes: attributes
      .slice(0, maxAttributes)
      .map((attribute) => describeAttribute(attribute, context.slugsById, context.detail)),
    canCreate: object.canInsert,
    canDelete: object.canDelete,
    canUpdate: object.canUpdate,
    dataSource: context.dataSourceNames.get(object.dataSourceId) ?? object.dataSourceId,
    labelAttribute: label?.slug ?? null,
    name: object.labelPlural,
    singular: object.labelSingular,
    slug: object.slug,
    table: `${object.sourceSchema}.${object.sourceTable}`,
    views: views.map(describeView),
  };
  if (object.description) {
    described.description = object.description;
  }
  if (object.isHidden) {
    described.hidden = true;
  }
  if (object.missing) {
    described.missing = true;
  }
  if (object.approxRows !== null) {
    described.approxRecords = object.approxRows;
  }
  if (object.primaryKey === null) {
    described.note = "No primary key: records can be listed but not opened or changed.";
  }
  if (attributes.length > maxAttributes) {
    described.moreAttributes = `${attributes.length - maxAttributes} more; describe the workspace with object "${object.slug}" for all of them.`;
  }
  return described;
};

/** Actions listed per target, merged: one entry per action with the objects it is offered on. */
const describeActions = (
  actions: readonly { action: PluginActionInfo; object: string | null }[],
): DescribedAction[] => {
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
    const described: DescribedAction = {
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
 * The actions the caller may run on the workspace and on each of these objects (as already
 * loaded), or null for a caller that runs no plugins. One runtime call, so each plugin's
 * readiness is checked once however many objects there are.
 */
const runnableActions = async (
  workspace: WorkspaceContext,
  schemas: readonly ObjectWithSchema[],
  options: RegistryOptions,
) => {
  if (!hasScope(workspace, "write")) {
    return null;
  }
  const targets = [null, ...schemas];
  const lists = await listPluginActionsByTarget(workspace, targets, options);
  return describeActions(
    lists.flatMap((actions, index) =>
      actions.map((action) => ({ action, object: targets[index]?.object.slug ?? null })),
    ),
  );
};

/**
 * The overview's objects with their attributes and views: `objects.get` for many objects, in two
 * queries whatever their number.
 */
const schemasOf = async (
  workspace: WorkspaceContext,
  objects: readonly CrmObject[],
): Promise<ObjectWithSchema[]> => {
  const attributes = await loadAttributeRowsByObject(
    db,
    workspace.organizationId,
    objects.map((object) => object.id),
  );
  const views = await listViewsByObject(db, workspace, attributes);
  return objects.map((object) => ({
    attributes: (attributes.get(object.id) ?? []).map((row) => toAttribute(row, object)),
    object,
    views: views.get(object.id) ?? [],
  }));
};

/** The workspace (or one object of it) as an agent starts from it. */
export const describeWorkspace = async (
  workspace: WorkspaceContext,
  input: DescribeWorkspaceInput,
  options: RegistryOptions = {},
): Promise<WorkspaceDescription> => {
  const [{ objects }, { dataSources }, one, viewTypes] = await Promise.all([
    listObjects(workspace),
    listDataSources(workspace),
    input.object ? getObject(workspace, input.object) : null,
    describeViewTypes(workspace.organizationId),
  ]);
  const schemas = one ? [one] : await schemasOf(workspace, objects.slice(0, MAX_OBJECTS));
  // The objects' actions from the objects and attributes just read, not read again per object.
  const actions = await runnableActions(workspace, schemas, options);
  const slugsById = new Map(objects.map((object) => [object.id, object.slug]));
  const dataSourceNames = new Map(dataSources.map((source) => [source.id, source.name]));
  const described: WorkspaceDescription = {
    dataSources: dataSources.map((source) => {
      const entry: DescribedDataSource = {
        accessMode: source.accessMode,
        name: source.name,
        objects: objects
          .filter((object) => object.dataSourceId === source.id)
          .map((object) => object.slug),
        status: source.status,
      };
      if (source.sample) {
        entry.sample = true;
      }
      return entry;
    }),
    dateFilters: RELATIVE_DATE_HELP,
    filterOperators: { ...OPERATORS_BY_VARIANT, reference: REFERENCE_OPERATORS },
    objects: schemas.map((schema) =>
      describeObject(schema, {
        dataSourceNames,
        detail: input.object ? "full" : "overview",
        slugsById,
      }),
    ),
    viewTypes,
  };
  if (actions) {
    described.actions = actions;
  }
  if (!input.object && objects.length > MAX_OBJECTS) {
    described.moreObjects = `${objects.length - MAX_OBJECTS} more objects not shown; describe one by its slug (objects_list names them all).`;
  }
  return described;
};
