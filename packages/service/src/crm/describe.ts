// The filter help every filter-taking tool relies on is served once here, not in each tool's schema.
// The overview shortens long parts and says so; one object described is told in full.
import type { Attribute } from "@repo/contract/crm/attribute-schema";
import { isRequiredOnCreate } from "@repo/contract/crm/attribute-schema";
import { selectOptionText } from "@repo/contract/crm/select-options";
import type { View } from "@repo/contract/crm/view-schema";
import {
  OPERATORS_BY_VARIANT,
  REFERENCE_OPERATORS,
  RELATIVE_DATE_HELP,
} from "@repo/contract/crm/filter-schema";
import type { CrmObject, ObjectWithSchema } from "@repo/contract/object/object-schema";
import { writeRefusalOf } from "@repo/contract/object/object-schema";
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

import { loadPluginAvailability } from "../plugins/availability";
import type { RegistryOptions } from "../plugins/registry";
import { getPluginRegistry } from "../plugins/registry";
import { listPluginActionsByTarget } from "../plugins/runtime";
import type { WorkspaceContext } from "../workspace/workspace-context";
import { hasScope } from "../workspace/procedure-access";
import { listDataSources } from "./data-sources";
import { toAttribute } from "./dto";
import { loadAttributeRowsByObject } from "./metadata";
import { getObject, listObjects } from "./objects";
import { describeViewType } from "./view-types";
import { listViewsByObject } from "./views";

const MAX_OBJECTS = 50;
const MAX_ATTRIBUTES = 60;
const MAX_ATTRIBUTES_ONE_OBJECT = 300;
const MAX_OPTIONS = 30;
const TEXT_LIMIT = 300;

type AttributeDetail = "full" | "overview";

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
  if (isRequiredOnCreate(attribute, attribute.writable)) {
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

const describedFilterOf = ({ filterVariant, type }: Attribute) => {
  if (filterVariant === null) {
    return null;
  }
  return type === "record_reference" ? "reference" : filterVariant;
};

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

const describeView = (view: View): DescribedView => {
  const described: DescribedView = { id: view.id, name: view.name, type: view.type };
  if (view.typeState !== "available") {
    described.typeState = view.typeState;
  }
  return described;
};

const describeViewTypes = async (organizationId: string): Promise<DescribedViewType[]> => {
  const registry = getPluginRegistry();
  const availability = await loadPluginAvailability(organizationId, { registry });
  return [...registry.viewTypes.values()]
    .filter((viewType) => availability.isOn(viewType.pluginId))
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
    canCreate: object.writeAccess.insert.allowed,
    canDelete: object.writeAccess.delete.allowed,
    canUpdate: object.writeAccess.update.allowed,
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
  const refusal = writeRefusalOf(object.writeAccess);
  if (refusal) {
    described.writeRefusal = refusal.reason;
  }
  if (object.primaryKey === null) {
    described.keyless = true;
  }
  if (attributes.length > maxAttributes) {
    described.moreAttributes = `${attributes.length - maxAttributes} more; describe the workspace with object "${object.slug}" for all of them.`;
  }
  return described;
};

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
    return described;
  });
};

/** One runtime call, so installations are read once however many objects there are. */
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

/** Three round trips whatever the number of objects: fields, views, then the views' layers. */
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

export const describeWorkspace = async (
  workspace: WorkspaceContext,
  input: DescribeWorkspaceInput,
  options: RegistryOptions = {},
): Promise<WorkspaceDescription> => {
  // The listing first: it may claim a sync of a source read long ago, and the sources read after
  // it then say so (`health`), where one read beside it could still say all is well.
  const { objects } = await listObjects(workspace);
  const [{ dataSources }, one, viewTypes] = await Promise.all([
    listDataSources(workspace),
    input.object ? getObject(workspace, input.object) : null,
    describeViewTypes(workspace.organizationId),
  ]);
  const schemas = one ? [one] : await schemasOf(workspace, objects.slice(0, MAX_OBJECTS));
  // The objects' actions from the objects and fields just read, not read again per object.
  const actions = await runnableActions(workspace, schemas, options);
  const slugsById = new Map(objects.map((object) => [object.id, object.slug]));
  const dataSourceNames = new Map(dataSources.map((source) => [source.id, source.name]));
  const described: WorkspaceDescription = {
    dataSources: dataSources.map((source) => {
      const entry: DescribedDataSource = {
        accessMode: source.accessMode,
        health: source.health,
        name: source.name,
        objects: objects
          .filter((object) => object.dataSourceId === source.id)
          .map((object) => object.slug),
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
